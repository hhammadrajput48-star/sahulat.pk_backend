import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { testOutbox } from '../../src/integrations/outbox.js';
import { RefreshToken, User, WorkerProfile, WorkerVerification } from '../../src/models/index.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  PASSWORD,
  cookieValue,
  customerBody,
  lastCode,
  makeApp,
  registerAgent,
  workerBody,
} from '../authHelpers.js';

const app = makeApp();
const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const API = '/api/v1/auth';

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(async () => {
  await clearDb();
  testOutbox.length = 0;
});

describe('registration', () => {
  it('creates a customer, starts a session with HttpOnly cookies and never returns secrets', async () => {
    const res = await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: 'Ali@Example.com' }));
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      email: 'ali@example.com',
      role: 'customer',
      emailVerified: false,
    });
    for (const key of ['passwordHash', 'tokenVersion', '_id'])
      expect(res.body.data.user).not.toHaveProperty(key);

    const cookies = res.headers['set-cookie'];
    const access = cookies.find((c) => c.startsWith('access_token='));
    const refresh = cookies.find((c) => c.startsWith('refresh_token='));
    for (const c of [access, refresh]) {
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/SameSite=Lax/i);
    }
    expect(refresh).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('stores an Argon2id hash, never the password', async () => {
    await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: 'hash@example.com' }));
    const stored = await User.findOne({ email: 'hash@example.com' }).select('+passwordHash');
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(stored.passwordHash).not.toContain(PASSWORD);
  });

  it('sends a verification code after registering', async () => {
    await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: 'code@example.com' }));
    expect(lastCode('code@example.com')).toMatch(/^\d{6}$/);
  });

  it('creates the worker profile and verification record for workers', async () => {
    const res = await request(app).post(`${API}/register`).send(workerBody());
    expect(res.status).toBe(201);
    const profile = await WorkerProfile.findOne({ user: res.body.data.user.id });
    expect(profile).toBeTruthy();
    const verification = await WorkerVerification.findOne({ workerProfile: profile._id });
    expect(verification.level).toBe('registered');
  });

  it('normalizes Pakistani phone numbers', async () => {
    const res = await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: undefined, phone: '0300 1234567' }));
    expect(res.status).toBe(201);
    expect(res.body.data.user.phone).toBe('+923001234567');
    expect(lastCode('+923001234567')).toMatch(/^\d{6}$/);
  });

  it('cannot register as admin or set privileged fields (mass assignment)', async () => {
    expect(
      (
        await request(app)
          .post(`${API}/register`)
          .send(customerBody({ role: 'admin' }))
      ).status,
    ).toBe(422);
    for (const extra of [
      { emailVerified: true },
      { status: 'active' },
      { adminPermissions: ['super'] },
      { tokenVersion: 9 },
    ]) {
      expect((await request(app).post(`${API}/register`).send(customerBody(extra))).status).toBe(
        422,
      );
    }
    expect(await User.countDocuments({ role: 'admin' })).toBe(0);
  });

  it('rejects weak passwords, bad emails, bad phones, markup in names and missing contact', async () => {
    for (const bad of [
      { password: 'short1' },
      { password: 'nonumbersatall' },
      { email: 'not-an-email' },
      { email: undefined, phone: '12345' },
      { fullName: '<script>alert(1)</script>' },
      { email: undefined },
    ]) {
      expect((await request(app).post(`${API}/register`).send(customerBody(bad))).status).toBe(422);
    }
  });

  it('rejects NoSQL operator objects', async () => {
    const res = await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: { $ne: null } }));
    expect(res.status).toBe(422);
  });

  it('returns 409 for a duplicate email (any letter case) or phone', async () => {
    await request(app)
      .post(`${API}/register`)
      .send(customerBody({ email: 'dup@example.com', phone: '03001112222' }));
    expect(
      (
        await request(app)
          .post(`${API}/register`)
          .send(customerBody({ email: 'DUP@example.com' }))
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`${API}/register`)
          .send(customerBody({ email: 'other@example.com', phone: '+923001112222' }))
      ).status,
    ).toBe(409);
  });
});

describe('login', () => {
  it('logs in with email or phone and returns the same error for wrong password and unknown account', async () => {
    const { body } = await registerAgent(
      app,
      customerBody({ email: 'login@example.com', phone: '03005556666' }),
    );
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: 'LOGIN@example.com', password: body.password })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: '0300-5556666', password: body.password })
      ).status,
    ).toBe(200);

    const wrong = await request(app)
      .post(`${API}/login`)
      .send({ identifier: 'login@example.com', password: 'Wrong-pass1' });
    const unknown = await request(app)
      .post(`${API}/login`)
      .send({ identifier: 'nobody@example.com', password: 'Wrong-pass1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('locks the account after repeated failures, even for the correct password', async () => {
    const { body } = await registerAgent(app, customerBody({ email: 'lock@example.com' }));
    for (let i = 0; i < 5; i += 1) {
      expect(
        (
          await request(app)
            .post(`${API}/login`)
            .send({ identifier: body.email, password: 'Wrong-pass1' })
        ).status,
      ).toBe(401);
    }
    const locked = await request(app)
      .post(`${API}/login`)
      .send({ identifier: body.email, password: body.password });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('LOGIN_LOCKED');
  });

  it('locks unknown accounts too (no account discovery)', async () => {
    for (let i = 0; i < 5; i += 1)
      await request(app)
        .post(`${API}/login`)
        .send({ identifier: 'ghost@example.com', password: 'Wrong-pass1' });
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: 'ghost@example.com', password: 'Wrong-pass1' })
      ).status,
    ).toBe(429);
  });

  it('a successful login resets the failure counter', async () => {
    const { body } = await registerAgent(app, customerBody({ email: 'reset@example.com' }));
    for (let i = 0; i < 4; i += 1)
      await request(app)
        .post(`${API}/login`)
        .send({ identifier: body.email, password: 'Wrong-pass1' });
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(200);
    for (let i = 0; i < 4; i += 1)
      await request(app)
        .post(`${API}/login`)
        .send({ identifier: body.email, password: 'Wrong-pass1' });
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(200);
  });

  it('blocks suspended accounts and treats deleted accounts as unknown', async () => {
    const { body, user } = await registerAgent(app, customerBody({ email: 'sus@example.com' }));
    await User.updateOne({ _id: user.id }, { $set: { status: 'suspended' } });
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(403);
    await User.updateOne({ _id: user.id }, { $set: { status: 'deleted' } });
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(401);
  });

  it('the session cookie opens protected routes; without it they return 401', async () => {
    const { agent, user } = await registerAgent(app);
    const me = await agent.get(`${API}/me`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.id).toBe(user.id);
    expect((await request(app).get(`${API}/me`)).status).toBe(401);
  });

  it('rejects state-changing requests from an untrusted Origin (CSRF)', async () => {
    const res = await request(app)
      .post(`${API}/login`)
      .set('Origin', 'http://evil.example')
      .send({ identifier: 'a@b.com', password: 'x' });
    expect(res.status).toBe(403);
  });
});

describe('refresh tokens', () => {
  const refreshWith = (token) =>
    request(app).post(`${API}/refresh`).set('Cookie', `refresh_token=${token}`);

  it('rotates the refresh token and stores only its hash', async () => {
    const reg = await request(app).post(`${API}/register`).send(customerBody());
    const first = cookieValue(reg, 'refresh_token');
    expect(await RefreshToken.countDocuments({ tokenHash: first })).toBe(0);
    expect(await RefreshToken.countDocuments({ tokenHash: sha256(first) })).toBe(1);

    const res = await refreshWith(first);
    expect(res.status).toBe(200);
    const second = cookieValue(res, 'refresh_token');
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(cookieValue(res, 'access_token')).toBeTruthy();
  });

  it('an immediately re-sent old token is rejected without killing the session (two tabs)', async () => {
    const reg = await request(app).post(`${API}/register`).send(customerBody());
    const first = cookieValue(reg, 'refresh_token');
    const rotated = await refreshWith(first);
    const second = cookieValue(rotated, 'refresh_token');

    expect((await refreshWith(first)).status).toBe(401);
    expect((await refreshWith(second)).status).toBe(200); // the new token still works
  });

  it('reusing an old token after the grace window revokes the whole session family (theft detection)', async () => {
    const reg = await request(app).post(`${API}/register`).send(customerBody());
    const first = cookieValue(reg, 'refresh_token');
    const second = cookieValue(await refreshWith(first), 'refresh_token');

    await RefreshToken.collection.updateOne(
      { tokenHash: sha256(first) },
      { $set: { revokedAt: new Date(Date.now() - 60_000) } },
    );
    expect((await refreshWith(first)).status).toBe(401);
    expect((await refreshWith(second)).status).toBe(401); // the thief's and the owner's tokens are both dead
  });

  it('rejects missing, unknown and expired tokens', async () => {
    expect((await request(app).post(`${API}/refresh`)).status).toBe(401);
    expect((await refreshWith('not-a-real-token')).status).toBe(401);

    const reg = await request(app).post(`${API}/register`).send(customerBody());
    const token = cookieValue(reg, 'refresh_token');
    await RefreshToken.collection.updateOne(
      { tokenHash: sha256(token) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect((await refreshWith(token)).status).toBe(401);
  });

  it('refuses to refresh for suspended users', async () => {
    const reg = await request(app).post(`${API}/register`).send(customerBody());
    await User.updateOne({ _id: reg.body.data.user.id }, { $set: { status: 'suspended' } });
    expect((await refreshWith(cookieValue(reg, 'refresh_token'))).status).toBe(401);
  });
});

describe('logout and revocation', () => {
  it('logout revokes the refresh token and clears the cookies', async () => {
    const { agent, res: reg } = await registerAgent(app);
    const refresh = cookieValue(reg, 'refresh_token');
    const out = await agent.post(`${API}/logout`);
    expect(out.status).toBe(200);
    expect(out.headers['set-cookie'].join(';')).toMatch(/refresh_token=;/);
    expect(
      (await request(app).post(`${API}/refresh`).set('Cookie', `refresh_token=${refresh}`)).status,
    ).toBe(401);
  });

  it('logout-all invalidates access tokens immediately and every refresh token', async () => {
    const {
      agent,
      body,
      res: reg,
    } = await registerAgent(app, customerBody({ email: 'all@example.com' }));
    const other = request.agent(app);
    const second = await other
      .post(`${API}/login`)
      .send({ identifier: body.email, password: body.password });
    expect((await other.get(`${API}/me`)).status).toBe(200);

    expect((await agent.post(`${API}/logout-all`)).status).toBe(200);
    expect((await other.get(`${API}/me`)).status).toBe(401); // other device's access token is dead at once
    expect(
      (
        await request(app)
          .post(`${API}/refresh`)
          .set('Cookie', `refresh_token=${cookieValue(second, 'refresh_token')}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`${API}/refresh`)
          .set('Cookie', `refresh_token=${cookieValue(reg, 'refresh_token')}`)
      ).status,
    ).toBe(401);
  });

  it('logout-all requires authentication', async () => {
    expect((await request(app).post(`${API}/logout-all`)).status).toBe(401);
  });
});

describe('change password', () => {
  it('needs the current password, then logs out other devices but keeps this one', async () => {
    const { agent, body } = await registerAgent(app, customerBody({ email: 'chg@example.com' }));
    const other = request.agent(app);
    await other.post(`${API}/login`).send({ identifier: body.email, password: body.password });

    const wrong = await agent
      .post(`${API}/change-password`)
      .send({ currentPassword: 'Wrong-pass1', newPassword: 'N3wSecretPass' });
    expect(wrong.status).toBe(400);
    const same = await agent
      .post(`${API}/change-password`)
      .send({ currentPassword: body.password, newPassword: body.password });
    expect(same.status).toBe(400);

    const ok = await agent
      .post(`${API}/change-password`)
      .send({ currentPassword: body.password, newPassword: 'N3wSecretPass' });
    expect(ok.status).toBe(200);
    expect((await agent.get(`${API}/me`)).status).toBe(200);
    expect((await other.get(`${API}/me`)).status).toBe(401);
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: 'N3wSecretPass' })
      ).status,
    ).toBe(200);
  });
});

describe('contact verification', () => {
  it('verifies an email with the emailed code', async () => {
    const { agent, body } = await registerAgent(app, customerBody({ email: 'verify@example.com' }));
    const code = lastCode(body.email);
    expect(
      (
        await agent
          .post(`${API}/verify-email/confirm`)
          .send({ code: code === '000000' ? '111111' : '000000' })
      ).status,
    ).toBe(400);
    const ok = await agent.post(`${API}/verify-email/confirm`).send({ code });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.emailVerified).toBe(true);
    expect((await agent.post(`${API}/verify-email/request`)).status).toBe(409); // already verified
  });

  it('a code cannot be reused', async () => {
    const { agent, body } = await registerAgent(app, customerBody({ email: 'once@example.com' }));
    const code = lastCode(body.email);
    expect((await agent.post(`${API}/verify-email/confirm`).send({ code })).status).toBe(200);
    await User.updateOne({ email: body.email }, { $set: { emailVerified: false } });
    expect((await agent.post(`${API}/verify-email/confirm`).send({ code })).status).toBe(400);
  });

  it('burns the code after too many wrong guesses', async () => {
    const { agent, body } = await registerAgent(app, customerBody({ email: 'brute@example.com' }));
    const code = lastCode(body.email);
    const wrong = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i += 1)
      expect((await agent.post(`${API}/verify-email/confirm`).send({ code: wrong })).status).toBe(
        400,
      );
    expect((await agent.post(`${API}/verify-email/confirm`).send({ code })).status).toBe(400);
  });

  it("one user's code does not verify another user", async () => {
    const a = await registerAgent(app, customerBody({ email: 'a-user@example.com' }));
    const b = await registerAgent(app, customerBody({ email: 'b-user@example.com' }));
    expect(
      (await b.agent.post(`${API}/verify-email/confirm`).send({ code: lastCode(a.body.email) }))
        .status,
    ).toBe(400);
    expect((await User.findOne({ email: b.body.email })).emailVerified).toBe(false);
  });

  it('enforces the resend cool-down', async () => {
    const { agent } = await registerAgent(app);
    const again = await agent.post(`${API}/verify-email/request`); // registration already sent one
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('OTP_COOLDOWN');
  });

  it('verifies a phone number by SMS and refuses when the account has none', async () => {
    const { agent, body } = await registerAgent(
      app,
      customerBody({ email: undefined, phone: '03007778888' }),
    );
    expect((await agent.post(`${API}/verify-email/request`)).status).toBe(400);
    const ok = await agent
      .post(`${API}/verify-phone/confirm`)
      .send({ code: lastCode('+923007778888') });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.phoneVerified).toBe(true);
    expect(body.phone).toBe('03007778888');
  });

  it('requires a login', async () => {
    expect(
      (await request(app).post(`${API}/verify-email/confirm`).send({ code: '123456' })).status,
    ).toBe(401);
  });
});

describe('password reset', () => {
  it('answers identically for known and unknown accounts', async () => {
    await registerAgent(app, customerBody({ email: 'known@example.com' }));
    const known = await request(app)
      .post(`${API}/password/forgot`)
      .send({ identifier: 'known@example.com' });
    const unknown = await request(app)
      .post(`${API}/password/forgot`)
      .send({ identifier: 'unknown@example.com' });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(testOutbox.filter((m) => m.to === 'unknown@example.com')).toHaveLength(0);
  });

  it('resets the password with the code, ends all sessions and cannot be replayed', async () => {
    const { agent, body } = await registerAgent(app, customerBody({ email: 'forgot@example.com' }));
    testOutbox.length = 0;
    await request(app).post(`${API}/password/forgot`).send({ identifier: body.email });
    const code = lastCode(body.email);
    const reset = (c, pw = 'Br4ndNewPass') =>
      request(app)
        .post(`${API}/password/reset`)
        .send({ identifier: body.email, code: c, newPassword: pw });

    expect((await reset(code === '000000' ? '111111' : '000000')).status).toBe(400);
    expect((await reset(code)).status).toBe(200);
    expect((await reset(code, 'An0therPass1')).status).toBe(400); // single use

    expect((await agent.get(`${API}/me`)).status).toBe(401); // old session is gone
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: body.password })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`${API}/login`)
          .send({ identifier: body.email, password: 'Br4ndNewPass' })
      ).status,
    ).toBe(200);
    expect((await User.findOne({ email: body.email })).emailVerified).toBe(true);
  });

  it('reset for an unknown account fails with the generic error', async () => {
    const res = await request(app)
      .post(`${API}/password/reset`)
      .send({ identifier: 'ghost@example.com', code: '123456', newPassword: 'Br4ndNewPass' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('OTP_INVALID');
  });

  it('enforces the password policy on the new password', async () => {
    const res = await request(app)
      .post(`${API}/password/reset`)
      .send({ identifier: 'a@b.com', code: '123456', newPassword: 'weak' });
    expect(res.status).toBe(422);
  });
});

describe('rate limiting', () => {
  it('limits repeated auth requests per client with the standard 429 envelope', async () => {
    const limited = makeApp({ authRateLimit: { limit: 3 } });
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push(
        (
          await request(limited)
            .post(`${API}/login`)
            .send({ identifier: 'x@example.com', password: 'Wrong-pass1' })
        ).status,
      );
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });
});
