import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diagnoseUpload, explain } from '../../scripts/lib/cloudinary-diagnose.js';

// A local fake of Cloudinary's upload endpoint (no real network, no real account).
let server;
let baseUrl;
let behaviour;
const seen = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, body });
      behaviour(req, res, body);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

const creds = {
  cloudName: 'demo',
  apiKey: '123456789012345',
  apiSecret: 'TOP-SECRET-VALUE-0123456789',
};

describe('diagnoseUpload', () => {
  it("reports Cloudinary's real reason from the X-Cld-Error header, and never sends the secret itself", async () => {
    seen.length = 0;
    behaviour = (_req, res) => {
      res.writeHead(403, { 'x-cld-error': 'Upload failed: cloud_name is disabled' });
      res.end();
    };
    const results = await diagnoseUpload({ ...creds, baseUrl });
    expect(results).toHaveLength(2);
    for (const r of results)
      expect(r).toMatchObject({
        status: 403,
        ok: false,
        message: 'Upload failed: cloud_name is disabled',
      });
    expect(results.map((r) => r.label)[0]).toMatch(/private/);
    expect(explain(results[0].message)).toMatch(/DISABLED/);

    expect(seen[0].url).toBe('/v1_1/demo/image/upload');
    expect(seen[0].body).toContain('name="signature"');
    expect(seen[0].body).toContain('name="type"');
    expect(seen.every((s) => !s.body.includes(creds.apiSecret))).toBe(true); // only the signature is sent
  });

  it('shows which kind of upload is refused, and deletes what it managed to upload', async () => {
    seen.length = 0;
    behaviour = (req, res, body) => {
      if (req.url.endsWith('/destroy'))
        return res.writeHead(200, { 'content-type': 'application/json' }).end('{"result":"ok"}');
      if (body.includes('private'))
        return res.writeHead(403, { 'x-cld-error': 'private type not allowed' }).end();
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{"public_id":"x"}');
    };
    const [priv, normal] = await diagnoseUpload({ ...creds, baseUrl });
    expect(priv).toMatchObject({ ok: false, status: 403 });
    expect(normal).toMatchObject({ ok: true, status: 200 });
    expect(seen.some((s) => s.url.endsWith('/image/destroy'))).toBe(true); // cleaned up
  });

  it('falls back to the JSON error body, and survives an unreachable server', async () => {
    behaviour = (_req, res) =>
      res
        .writeHead(401, { 'content-type': 'application/json' })
        .end('{"error":{"message":"Invalid Signature abc"}}');
    expect((await diagnoseUpload({ ...creds, baseUrl }))[0].message).toBe('Invalid Signature abc');
    const unreachable = await diagnoseUpload({ ...creds, baseUrl: 'http://127.0.0.1:1' });
    expect(unreachable[0]).toMatchObject({ ok: false, status: 0 });
  });

  it('gives a plain-language hint for the common causes', () => {
    expect(explain('Upload failed: cloud_name is disabled')).toMatch(/DISABLED/);
    expect(explain('Account usage limit exceeded')).toMatch(/limit/i);
    expect(explain('Invalid Signature')).toMatch(/secret/i);
    expect(explain('Invalid api_key 123')).toMatch(/key/i);
    expect(explain('something unexpected')).toMatch(/Send this message/);
  });
});
