import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { makeTestApp } from '../helpers.js';

vi.mock('../../src/models/User.js', () => ({ User: { findById: vi.fn() } }));

const { User } = await import('../../src/models/User.js');
const { authenticate } = await import('../../src/middleware/authenticate.js');
const { authorize } = await import('../../src/middleware/authorize.js');
const { requireVerifiedContact } = await import('../../src/middleware/requireVerified.js');
const { signAccessToken } = await import('../../src/utils/tokens.js');
const { env } = await import('../../src/config/env.js');

const app = makeTestApp((a) => {
  a.get('/me', authenticate, (req, res) => res.json({ user: req.user }));
  a.get('/admin-only', authenticate, authorize('admin'), (_req, res) => res.json({ ok: true }));
  a.get('/verified-only', authenticate, requireVerifiedContact, (_req, res) =>
    res.json({ ok: true }),
  );
});

const mockUser = (doc) =>
  User.findById.mockReturnValue({ select: () => ({ lean: async () => doc }) });
const tokenFor = (id, role, tokenVersion = 0) => signAccessToken({ id, role, tokenVersion });
const cookie = (t) => `access_token=${t}`;

beforeEach(() => User.findById.mockReset());

describe('authenticate', () => {
  it('rejects requests without a token (401)', async () => {
    const res = await request(app).get('/me');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('rejects a garbage token', async () => {
    const res = await request(app).get('/me').set('Cookie', cookie('garbage'));
    expect(res.status).toBe(401);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const forged = jwt.sign({ role: 'admin', tv: 0 }, 'x'.repeat(40), {
      algorithm: 'HS256',
      subject: 'u1',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    const res = await request(app).get('/me').set('Cookie', cookie(forged));
    expect(res.status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const expired = jwt.sign(
      { role: 'customer', tv: 0, exp: Math.floor(Date.now() / 1000) - 60 },
      env.JWT_SECRET,
      { algorithm: 'HS256', subject: 'u1', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE },
    );
    const res = await request(app).get('/me').set('Cookie', cookie(expired));
    expect(res.status).toBe(401);
  });

  it('rejects an unsigned "alg: none" token', async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      sub: 'u1',
      role: 'admin',
      tv: 0,
      iss: env.JWT_ISSUER,
      aud: env.JWT_AUDIENCE,
      exp: Math.floor(Date.now() / 1000) + 600,
    })}.`;
    const res = await request(app).get('/me').set('Cookie', cookie(none));
    expect(res.status).toBe(401);
  });

  it('accepts a valid cookie and uses the DB role, not the client', async () => {
    mockUser({ _id: 'u1', role: 'customer', status: 'active', tokenVersion: 0 });
    const res = await request(app)
      .get('/me')
      .set('Cookie', cookie(tokenFor('u1', 'customer')));
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: 'u1',
      role: 'customer',
      status: 'active',
      emailVerified: false,
      phoneVerified: false,
      adminPermissions: [],
    });
  });

  it('accepts a valid Bearer token', async () => {
    mockUser({ _id: 'u1', role: 'customer', status: 'active', tokenVersion: 0 });
    const res = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${tokenFor('u1', 'customer')}`);
    expect(res.status).toBe(200);
  });

  it('revokes tokens when tokenVersion changed', async () => {
    mockUser({ _id: 'u1', role: 'customer', status: 'active', tokenVersion: 1 });
    const res = await request(app)
      .get('/me')
      .set('Cookie', cookie(tokenFor('u1', 'customer', 0)));
    expect(res.status).toBe(401);
  });

  it('rejects tokens of deleted or missing users', async () => {
    mockUser(null);
    expect(
      (
        await request(app)
          .get('/me')
          .set('Cookie', cookie(tokenFor('u1', 'customer')))
      ).status,
    ).toBe(401);
    mockUser({ _id: 'u1', role: 'customer', status: 'deleted', tokenVersion: 0 });
    expect(
      (
        await request(app)
          .get('/me')
          .set('Cookie', cookie(tokenFor('u1', 'customer')))
      ).status,
    ).toBe(401);
  });

  it('blocks suspended accounts with 403', async () => {
    mockUser({ _id: 'u1', role: 'customer', status: 'suspended', tokenVersion: 0 });
    const res = await request(app)
      .get('/me')
      .set('Cookie', cookie(tokenFor('u1', 'customer')));
    expect(res.status).toBe(403);
  });
});

describe('authorize (RBAC)', () => {
  it.each(['customer', 'worker'])('forbids a %s from an admin route (403)', async (role) => {
    mockUser({ _id: 'u1', role, status: 'active', tokenVersion: 0 });
    const res = await request(app)
      .get('/admin-only')
      .set('Cookie', cookie(tokenFor('u1', role)));
    expect(res.status).toBe(403);
  });

  it('allows an admin', async () => {
    mockUser({ _id: 'a1', role: 'admin', status: 'active', tokenVersion: 0 });
    const res = await request(app)
      .get('/admin-only')
      .set('Cookie', cookie(tokenFor('a1', 'admin')));
    expect(res.status).toBe(200);
  });

  it('cannot escalate by forging a role claim: DB role wins', async () => {
    mockUser({ _id: 'u1', role: 'customer', status: 'active', tokenVersion: 0 });
    const res = await request(app)
      .get('/admin-only')
      .set('Cookie', cookie(tokenFor('u1', 'admin')));
    expect(res.status).toBe(403);
  });
});

describe('requireVerifiedContact', () => {
  const call = (doc) => {
    mockUser({ _id: 'u1', role: 'customer', status: 'active', tokenVersion: 0, ...doc });
    return request(app)
      .get('/verified-only')
      .set('Cookie', cookie(tokenFor('u1', 'customer')));
  };

  it('blocks users who verified neither email nor phone (403)', async () => {
    const res = await call({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('VERIFICATION_REQUIRED');
  });

  it('allows a verified email or a verified phone', async () => {
    expect((await call({ emailVerified: true })).status).toBe(200);
    expect((await call({ phoneVerified: true })).status).toBe(200);
  });
});
