import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { createLocalStorage } from '../../src/integrations/storage/local.js';
import { getStorage } from '../../src/integrations/storage/index.js';
import {
  DOCUMENT_MIMES,
  IMAGE_MIMES,
  processUpload,
  signFileToken,
  verifyFileToken,
} from '../../src/modules/files/files.service.js';
import { createRateLimiter } from '../../src/middleware/rateLimiter.js';
import { jpeg, jpegWithExif, pdf, png } from '../fileHelpers.js';

const upload = (buffer, originalname = 'photo.png') => ({ buffer, originalname });
const read = async (file) => {
  const chunks = [];
  for await (const c of await getStorage().getStream(file)) chunks.push(c);
  return Buffer.concat(chunks);
};
const folder = () => `unit/${Math.random().toString(36).slice(2)}`;

describe('processUpload: validates by real content', () => {
  it('accepts real images and stores them privately under a random server-made key', async () => {
    const f = folder();
    const file = await processUpload(upload(await png(), 'My Kitchen.png'), {
      folder: f,
      allowed: IMAGE_MIMES,
    });
    expect(file).toMatchObject({
      mimeType: 'image/png',
      resourceType: 'image',
      access: 'private',
      provider: 'local',
      originalName: 'My Kitchen.png',
    });
    expect(file.publicId).toMatch(new RegExp(`^${f}/[0-9a-f-]{36}\\.png$`));
    expect(file.publicId).not.toContain('Kitchen');
    expect(Buffer.isBuffer(await read(file))).toBe(true);
  });

  it('ignores the claimed name and type: disguised files are rejected', async () => {
    const attempts = {
      'text pretending to be a PNG': Buffer.from('this is just text, not an image'),
      'HTML page': Buffer.from('<html><script>alert(1)</script></html>'),
      'SVG with script': Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ),
      'Windows executable': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]),
      'empty file': Buffer.alloc(0),
      'truncated PNG header': (await png()).subarray(0, 12),
    };
    for (const [name, buffer] of Object.entries(attempts)) {
      await expect(
        processUpload(upload(buffer, 'photo.png'), { folder: folder(), allowed: DOCUMENT_MIMES }),
        name,
      ).rejects.toMatchObject({ statusCode: 422 });
    }
  });

  it('only allows PDFs where documents are allowed', async () => {
    await expect(
      processUpload(upload(pdf(), 'a.pdf'), { folder: folder(), allowed: IMAGE_MIMES }),
    ).rejects.toMatchObject({ statusCode: 422 });
    const file = await processUpload(upload(pdf(), 'cert.pdf'), {
      folder: folder(),
      allowed: DOCUMENT_MIMES,
    });
    expect(file).toMatchObject({ mimeType: 'application/pdf', resourceType: 'raw' });
    expect((await read(file)).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('strips EXIF metadata (GPS-like location data) from photos', async () => {
    const original = await jpegWithExif();
    expect(original.includes(Buffer.from('SECRET-HOME-LOCATION'))).toBe(true); // the input really carries it
    expect((await sharp(original).metadata()).exif).toBeTruthy();

    const file = await processUpload(upload(original, 'phone.jpg'), {
      folder: folder(),
      allowed: IMAGE_MIMES,
    });
    const stored = await read(file);
    expect(stored.includes(Buffer.from('SECRET-HOME-LOCATION'))).toBe(false);
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(file.mimeType).toBe('image/jpeg');
  });

  it('shrinks very large images and rejects pixel bombs without decoding them', async () => {
    const big = await sharp({
      create: { width: 6000, height: 3000, channels: 3, background: '#888' },
    })
      .jpeg()
      .toBuffer();
    const file = await processUpload(upload(big, 'big.jpg'), {
      folder: folder(),
      allowed: IMAGE_MIMES,
    });
    const meta = await sharp(await read(file)).metadata();
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(4096);

    const bomb = await png(10, 10);
    bomb.writeUInt32BE(30_000, 16); // IHDR width
    bomb.writeUInt32BE(30_000, 20); // IHDR height  (900 megapixels)
    await expect(
      processUpload(upload(bomb), { folder: folder(), allowed: IMAGE_MIMES }),
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('cleans hostile file names', async () => {
    const names = {
      '../../etc/passwd.png': 'passwd.png',
      'C:\\Users\\me\\secret.png': 'secret.png',
      '<script>alert(1)</script>.png': 'script_.png', // "/" counts as a path separator
      '<img src=x onerror=alert(1)>.png': '_img src_x onerror_alert_1__.png',
      '.hidden.png': 'hidden.png',
      '': 'upload.png',
    };
    for (const [input, expected] of Object.entries(names)) {
      const file = await processUpload(upload(await png(), input), {
        folder: folder(),
        allowed: IMAGE_MIMES,
      });
      expect(file.originalName).toBe(expected);
      expect(file.publicId).not.toMatch(/passwd|secret|script/);
    }
    const long = await processUpload(upload(await png(), `${'a'.repeat(300)}.png`), {
      folder: folder(),
      allowed: IMAGE_MIMES,
    });
    expect(long.originalName.length).toBeLessThanOrEqual(100);
  });

  it('re-encoding keeps a valid image of the same type', async () => {
    const file = await processUpload(upload(await jpeg(), 'x.jpg'), {
      folder: folder(),
      allowed: IMAGE_MIMES,
    });
    expect((await sharp(await read(file)).metadata()).format).toBe('jpeg');
  });
});

describe('local storage is confined to its folder', () => {
  const root = path.resolve('./storage-test/unit-confine');
  const storage = createLocalStorage(root);

  it('refuses keys that could escape the folder', async () => {
    for (const key of [
      '../evil.png',
      '../../etc/passwd.png',
      '/etc/passwd.png',
      'a/../../b.png',
      'a\\b.png',
      'no-extension',
      'UPPER/case.png',
    ]) {
      await expect(storage.put({ key, buffer: Buffer.from('x') }), key).rejects.toThrow(
        'Invalid storage key',
      );
      await expect(storage.getStream({ publicId: key }), key).rejects.toThrow();
    }
    expect(fs.existsSync(path.resolve(root, '..', 'evil.png'))).toBe(false);
  });

  it('never overwrites an existing file, and a missing file is a clean 404', async () => {
    await storage.put({ key: 'a/one.png', buffer: Buffer.from('first') });
    await expect(
      storage.put({ key: 'a/one.png', buffer: Buffer.from('second') }),
    ).rejects.toThrow();
    expect(fs.readFileSync(path.resolve(root, 'a/one.png')).toString()).toBe('first');
    await expect(storage.getStream({ publicId: 'a/missing.png' })).rejects.toMatchObject({
      statusCode: 404,
    });
    await storage.remove({ publicId: 'a/one.png' });
    await storage.remove({ publicId: 'a/one.png' }); // removing twice is fine
  });
});

describe('signed file links', () => {
  const claims = { kind: 'booking.attachment', parentId: 'p1', fileId: 'f1', userId: 'u1' };

  it('round-trips and carries the user, file and expiry', () => {
    const { token, expiresAt } = signFileToken(claims);
    expect(verifyFileToken(token)).toMatchObject({ k: claims.kind, p: 'p1', f: 'f1', u: 'u1' });
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 301_000);
  });

  it('rejects tampered, forged, malformed and expired tokens', () => {
    const { token } = signFileToken(claims);
    const [body, sig] = token.split('.');
    const forgedBody = Buffer.from(
      JSON.stringify({
        k: 'booking.attachment',
        p: 'p1',
        f: 'f1',
        u: 'attacker',
        e: 9_999_999_999,
      }),
    ).toString('base64url');
    for (const bad of [
      `${forgedBody}.${sig}`,
      `${body}.${sig.slice(0, -2)}AA`,
      `${body}.`,
      body,
      `${token}.extra`,
      '',
      'a.b',
      `${body}.${sig}`.replace('.', '..'),
    ]) {
      expect(() => verifyFileToken(bad), bad).toThrow(/invalid or has expired/);
    }
    const old = signFileToken(claims, Date.now() - 10 * 60_000).token;
    expect(() => verifyFileToken(old)).toThrow(/invalid or has expired/);
    expect(() => verifyFileToken(token, Date.now() + 10 * 60_000)).toThrow(
      /invalid or has expired/,
    );
  });
});

describe('per-user upload limiter', () => {
  it('counts each user separately', async () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      limit: 2,
      keyGenerator: (req) => req.user.id,
    });
    const hit = (id) =>
      new Promise((resolve) => {
        const res = {
          setHeader() {},
          getHeader() {},
          set() {},
          status() {
            return this;
          },
          json() {},
        };
        limiter(
          {
            user: { id },
            ip: '1.1.1.1',
            app: { get: () => false },
            headers: {},
            method: 'POST',
            get: () => undefined,
          },
          res,
          (err) => resolve(err ? err.statusCode : 'ok'),
        );
      });
    expect([await hit('a'), await hit('a'), await hit('a')]).toEqual(['ok', 'ok', 429]);
    expect(await hit('b')).toBe('ok'); // another user is unaffected
  });
});
