import http from 'node:http';
import { io as connect } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { parseCookies, tokenFromHandshake } from '../../src/sockets/auth.js';
import { createEventLimiter } from '../../src/sockets/eventLimiter.js';
import { createSocketServer } from '../../src/sockets/index.js';
import { emitToUser, setIo } from '../../src/sockets/realtime.js';
import { socketSendSchema } from '../../src/modules/chats/chats.validators.js';

describe('socket helpers', () => {
  it('parses cookies and reads the login token from a cookie or from auth', () => {
    expect(parseCookies('a=1; access_token=abc%20d; b="x"')).toMatchObject({
      a: '1',
      access_token: 'abc d',
      b: 'x',
    });
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('x'.repeat(5000))).toEqual({});
    expect(tokenFromHandshake({ headers: { cookie: 'access_token=T1' }, auth: {} })).toBe('T1');
    expect(tokenFromHandshake({ headers: {}, auth: { token: 'T2' } })).toBe('T2');
    expect(tokenFromHandshake({ headers: {}, auth: { token: { $ne: 1 } } })).toBeNull();
  });

  it('limits events per socket then calls it abusive', () => {
    const limiter = createEventLimiter({ limit: 3, windowMs: 1000, hardFactor: 2 });
    const s = {};
    expect([1, 2, 3].map(() => limiter.check(s, 0))).toEqual(['ok', 'ok', 'ok']);
    expect(limiter.check(s, 1)).toBe('limited');
    expect(limiter.check(s, 2)).toBe('limited');
    expect(limiter.check(s, 3)).toBe('limited');
    expect(limiter.check(s, 4)).toBe('abusive');
    expect(limiter.check(s, 2000)).toBe('ok'); // new window
  });

  it('validates the send-message payload strictly', () => {
    const ok = {
      chatId: 'a'.repeat(24).replace(/a/g, '1'),
      body: 'hello',
      clientMessageId: 'abcdefgh',
    };
    expect(socketSendSchema.safeParse(ok).success).toBe(true);
    expect(socketSendSchema.safeParse({ ...ok, room: 'x' }).success).toBe(false);
    expect(socketSendSchema.safeParse({ ...ok, body: '<b>' }).success).toBe(false);
  });
});

describe('socket server (real sockets, fake login)', () => {
  const open = [];
  afterEach(async () => {
    for (const c of open.splice(0)) c.close();
    setIo(null);
  });

  async function start(deps = {}) {
    const server = http.createServer();
    const io = createSocketServer(server, {
      authenticate: async (h) => {
        if (h.auth?.token !== 'good') throw new Error('no');
        return {
          user: { id: 'u1', role: 'customer' },
          tokenVersion: 0,
          expiresAt: Date.now() + 60_000,
        };
      },
      sessionStillValid: async () => true,
      ...deps,
    });
    await new Promise((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${server.address().port}`;
    const client = (opts = {}) => {
      const c = connect(url, { transports: ['websocket'], reconnection: false, ...opts });
      open.push(c);
      return c;
    };
    return { io, client, close: () => new Promise((r) => io.close(r)) };
  }
  const once = (c, ev) => new Promise((r) => c.once(ev, r));

  it('refuses a connection without a valid login', async () => {
    const s = await start();
    const bad = s.client({ auth: { token: 'nope' } });
    const err = await once(bad, 'connect_error');
    expect(err.message).toBe('UNAUTHORIZED');
    await s.close();
  });

  it('refuses a browser Origin that is not allowed', async () => {
    const s = await start();
    const evil = s.client({
      auth: { token: 'good' },
      extraHeaders: { Origin: 'https://evil.example' },
    });
    await once(evil, 'connect_error');
    expect(evil.connected).toBe(false);
    await s.close();
  });

  it('puts the user only in their own room and delivers events there', async () => {
    const s = await start();
    const c = s.client({ auth: { token: 'good' }, extraHeaders: { Origin: env.CLIENT_URL[0] } });
    await once(c, 'connect');
    const got = once(c, 'notification:new');
    emitToUser('u1', 'notification:new', { id: 'n1' });
    expect(await got).toEqual({ id: 'n1' });
    // an event for somebody else never arrives
    let leaked = false;
    c.on('notification:new', () => (leaked = true));
    emitToUser('u2', 'notification:new', { id: 'n2' });
    await new Promise((r) => setTimeout(r, 150));
    expect(leaked).toBe(false);
    await s.close();
  });

  it('answers bad payloads with a validation error and rate limits floods', async () => {
    const s = await start({
      limiter: createEventLimiter({ limit: 2, windowMs: 10_000, hardFactor: 50 }),
    });
    const c = s.client({ auth: { token: 'good' }, extraHeaders: { Origin: env.CLIENT_URL[0] } });
    await once(c, 'connect');
    const ack = (ev, p) => new Promise((r) => c.emit(ev, p, r));
    expect(
      await ack('message:send', { chatId: 'x', body: '<b>', clientMessageId: '1' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await ack('chat:read', { chatId: 'bad', extra: 1 })).toMatchObject({ ok: false });
    expect(await ack('chat:read', { chatId: 'bad' })).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    });
    await s.close();
  });

  it('disconnects a socket whose session is no longer valid', async () => {
    const s = await start({ sessionStillValid: async () => false });
    const c = s.client({ auth: { token: 'good' }, extraHeaders: { Origin: env.CLIENT_URL[0] } });
    await once(c, 'connect');
    const expired = once(c, 'session:expired');
    const closed = once(c, 'disconnect');
    c.emit('chat:typing', { chatId: '1'.repeat(24) });
    await expired;
    await closed;
    await s.close();
  });
});
