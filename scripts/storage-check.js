// Verifies the configured storage driver end to end: store -> read back -> delete, for an image and a PDF.
// Run it after setting STORAGE_DRIVER (and CLOUDINARY_* for cloudinary) in .env:   npm run storage:check
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getStorage } from '../src/integrations/storage/index.js';

const collect = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
};

const samples = [
  {
    name: 'image (png)',
    mimeType: 'image/png',
    ext: 'png',
    buffer: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#2e7d32' } })
      .png()
      .toBuffer(),
  },
  {
    name: 'document (pdf)',
    mimeType: 'application/pdf',
    ext: 'pdf',
    buffer: Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
    ),
  },
];

const storage = getStorage();
console.log(`Storage driver: ${storage.driver}`);
let failed = false;

// Cloudinary only: check the credentials first and ask Cloudinary what is wrong. The secret is never printed.
if (storage.driver === 'cloudinary') {
  const { v2: cloudinary } = await import('cloudinary');
  const { env } = await import('../src/config/env.js');
  const name = env.CLOUDINARY_CLOUD_NAME ?? '';
  const key = env.CLOUDINARY_API_KEY ?? '';
  const secret = env.CLOUDINARY_API_SECRET ?? '';
  const bad = (v) => /\s|["'`]/.test(v);

  console.log('\nCredentials as the app reads them (secret is never shown):');
  console.log(`  cloud name : ${name}${bad(name) ? '   <-- contains a space or quote' : ''}`);
  console.log(
    `  api key    : ${'*'.repeat(Math.max(key.length - 4, 0))}${key.slice(-4)} (${key.length} characters)${/^\d{15}$/.test(key) ? '' : '   <-- usually exactly 15 digits'}${bad(key) ? ' <-- contains a space or quote' : ''}`,
  );
  console.log(
    `  api secret : ${secret.length} characters${secret.length === 27 ? '' : '   <-- usually 27 characters'}${bad(secret) ? ' <-- contains a space or quote' : ''}`,
  );

  try {
    await cloudinary.api.ping();
    console.log('  Cloudinary accepted these credentials (ping OK).');
    try {
      const u = await cloudinary.api.usage();
      const c = u.credits ?? {};
      console.log(
        `  Plan: ${u.plan ?? '?'} | credits used: ${c.usage ?? '?'} of ${c.limit ?? '?'}${c.used_percent !== undefined ? ` (${c.used_percent}%)` : ''} | stored assets: ${u.resources ?? u.objects?.usage ?? '?'}`,
      );
    } catch (e) {
      console.log(`  (could not read account usage: ${e.error?.message ?? e.message})`);
    }
    console.log('');
  } catch (err) {
    const info = err.error ?? err;
    const code = info.http_code ?? info.status;
    console.log(`  Cloudinary REJECTED them: ${code ?? ''} ${info.message ?? err.message}`);
    const hints = {
      401: 'The API key or secret is wrong. After "Generate New API Key" the key AND the secret are both new: copy both into .env.',
      403: 'The key is not allowed: it may be DISABLED in Settings > API Keys (check it shows Active), or the key and secret are from different pairs, or the account is not a Programmable Media account.',
      404: 'The cloud name is wrong. Copy it exactly from the Cloudinary dashboard.',
    };
    console.log(
      `  Hint: ${hints[code] ?? 'Check the three CLOUDINARY_* values in .env against the dashboard.'}\n`,
    );
    process.exit(1);
  }
}

for (const sample of samples) {
  try {
    const { publicId } = await storage.put({
      key: `healthcheck/${randomUUID()}.${sample.ext}`,
      buffer: sample.buffer,
      mimeType: sample.mimeType,
    });
    const back = await collect(await storage.getStream({ publicId, mimeType: sample.mimeType }));
    const same = Buffer.compare(back, sample.buffer) === 0;
    await storage.remove({ publicId, mimeType: sample.mimeType });
    console.log(
      `${same ? 'PASS' : 'FAIL'}  ${sample.name}: stored, read back${same ? ' (identical)' : ' (CONTENT DIFFERS)'}, deleted`,
    );
    if (!same) failed = true;
  } catch (err) {
    failed = true;
    console.log(
      `FAIL  ${sample.name}: ${err.http_code ? `[${err.http_code}] ` : ''}${err.message}`,
    );
  }
}
if (failed && storage.driver === 'cloudinary') {
  const { diagnoseUpload, explain } = await import('./lib/cloudinary-diagnose.js');
  const { env } = await import('../src/config/env.js');
  console.log(
    '\nAsking Cloudinary directly why the upload was refused (its own X-Cld-Error message):',
  );
  const results = await diagnoseUpload({
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
  });
  for (const r of results) {
    console.log(
      `  ${r.label}: HTTP ${r.status}${r.ok ? ' (accepted)' : ` - Cloudinary says: "${r.message}"`}`,
    );
    if (!r.ok) console.log(`     -> ${explain(r.message)}`);
  }
}
console.log(failed ? '\nStorage check FAILED.' : '\nStorage check passed.');
process.exit(failed ? 1 : 0);
