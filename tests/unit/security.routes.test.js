// Automatic security sweep over EVERY route of the real app (needs no database).
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { collectRoutes } from '../../scripts/lib/routeInventory.js';

const PUBLIC = new Set([
  'GET /api/v1/health',
  'GET /api/v1/health/ready',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/password/forgot',
  'POST /api/v1/auth/password/reset',
  'GET /api/v1/categories',
  'GET /api/v1/categories/:id',
  'GET /api/v1/services',
  'GET /api/v1/services/:id',
  'POST /api/v1/payments/webhook', // protected by its HMAC signature instead of a login
  'POST /api/v1/payments/return', // customer's browser coming back from the gateway: signature checked
  'POST /api/v1/voice/twilio/incoming', // Twilio only: request signature checked on all four
  'POST /api/v1/voice/twilio/consent',
  'POST /api/v1/voice/twilio/turn',
  'POST /api/v1/voice/twilio/status',
]);
const RETURN = 'POST /api/v1/payments/return'; // the one route that accepts the gateway's own Origin
const key = (r) => `${r.method} ${r.path}`;
const fill = (p) => p.replace(/:[A-Za-z]+/g, '507f1f77bcf86cd799439011');

let app;
let routes;
beforeAll(async () => {
  ({ app, routes } = await collectRoutes());
});

describe('route inventory', () => {
  it('finds the whole API', () => {
    expect(routes.length).toBeGreaterThan(150);
  });

  it('only the expected routes are public', () => {
    const open = routes
      .filter((r) => !r.requiresLogin)
      .map(key)
      .sort();
    expect(open).toEqual([...PUBLIC].sort());
  });

  it('every /admin route has a role or permission guard', () => {
    const bad = routes.filter(
      (r) => r.path.includes('/admin/') && !r.roles.length && !r.permissions.length,
    );
    expect(bad.map(key)).toEqual([]);
  });
});

describe('authentication sweep', () => {
  it('every protected route answers 401 without login', async () => {
    const failures = [];
    for (const r of routes.filter((x) => x.requiresLogin)) {
      const res = await request(app)[r.method.toLowerCase()](fill(r.path)).send({});
      if (res.status !== 401) failures.push(`${key(r)} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  }, 60000);

  it('a forged cookie is rejected', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', ['access_token=forged.jwt.value']);
    expect(res.status).toBe(401);
  });
});

describe('CSRF origin guard', () => {
  it('a foreign Origin is refused on every state-changing route', async () => {
    const failures = [];
    for (const r of routes.filter(
      (x) => x.method !== 'GET' && key(x) !== 'POST /api/v1/payments/webhook' && key(x) !== RETURN,
    )) {
      const res = await request(app)
        [r.method.toLowerCase()](fill(r.path))
        .set('Origin', 'https://evil.example')
        .send({});
      if (res.status !== 403) failures.push(`${key(r)} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  }, 60000);
});

describe('signed callbacks', () => {
  it('the payment return route needs a valid gateway signature even with a foreign Origin', async () => {
    const res = await request(app)
      .post('/api/v1/payments/return')
      .set('Origin', 'https://sandbox.jazzcash.example')
      .type('form')
      .send({
        pp_TxnRefNo: 'T1',
        pp_Amount: '100',
        pp_ResponseCode: '000',
        pp_SecureHash: 'A'.repeat(64),
      });
    expect(res.status).toBe(303);
    expect(res.headers.location).toContain('status=invalid');
  });

  it('Twilio routes refuse unsigned requests', async () => {
    for (const path of ['incoming', 'consent', 'turn', 'status']) {
      const res = await request(app)
        .post(`/api/v1/voice/twilio/${path}`)
        .type('form')
        .send({ CallSid: 'CA1' });
      expect(res.status).toBe(403);
    }
  });
});

describe('hardening', () => {
  it('sends security headers and hides the framework', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options'] ?? res.headers['content-security-policy']).toBeTruthy();
  });

  it('unknown route is a JSON 404 without a stack trace', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules|\bat .*\.js:\d+/);
  });

  it('malformed JSON is a clean 400 without a stack trace', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules|SyntaxError/);
  });

  it('oversized JSON is refused with 413', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'a', password: 'x'.repeat(2 * 1024 * 1024) });
    expect(res.status).toBe(413);
  });

  it('NoSQL-injection operators in login are rejected as invalid input', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(422);
  });

  it('prototype-pollution payloads do not pollute and are rejected', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(
        '{"identifier":"a","password":"b","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}',
      );
    expect([400, 422]).toContain(res.status);
    expect({}.polluted).toBeUndefined();
  });

  it('webhook without a valid signature is refused', async () => {
    const res = await request(app).post('/api/v1/payments/webhook').send({ any: 'thing' });
    expect([400, 401, 403, 503]).toContain(res.status);
  });
});

describe('secrets are not in the source', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const patterns = [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /sk-ant-[A-Za-z0-9_-]{20,}/,
    /AIza[0-9A-Za-z_-]{35}/,
    /mongodb(?:\+srv)?:\/\/[^\s:@/]+:[^\s<@/][^\s@/]{2,}@(?!localhost|127\.0\.0\.1)/,
    /rediss?:\/\/[^\s:@/]*:[^\s<@/][^\s@/]{5,}@/,
    /cloudinary:\/\/\d+:[A-Za-z0-9_-]+@/,
  ];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      if (['node_modules', 'storage', '.git'].includes(e.name) || e.name.startsWith('storage'))
        return [];
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });

  it('no keys or passwords in code, docs or examples', () => {
    const hits = [];
    const files = ['src', 'scripts', 'docs'].flatMap((d) =>
      fs.existsSync(path.join(root, d)) ? walk(path.join(root, d)) : [],
    );
    for (const f of [
      ...files,
      path.join(root, '.env.example'),
      path.join(root, 'docker-compose.yml'),
    ]) {
      if (!fs.existsSync(f) || f.endsWith('security.routes.test.js')) continue;
      const text = fs.readFileSync(f, 'utf8');
      for (const p of patterns) if (p.test(text)) hits.push(`${path.relative(root, f)} ~ ${p}`);
    }
    expect(hits).toEqual([]);
  });
});
