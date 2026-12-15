import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createApp } from '../../src/app.js';
import { createRateLimiter } from '../../src/middleware/rateLimiter.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';

const app = createApp();

describe('app basics', () => {
  it('GET /api/v1/health returns the standard success envelope', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'OK', data: { status: 'up' } });
  });

  it('readiness returns 503 when database/redis are not connected', async () => {
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('malformed JSON returns 400, oversized body returns 413', async () => {
    const bad = await request(app)
      .post('/api/v1/x')
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(bad.status).toBe(400);
    const big = await request(app)
      .post('/api/v1/x')
      .send({ data: 'a'.repeat(200_000) });
    expect(big.status).toBe(413);
  });

  it('sets security headers and hides x-powered-by', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('replaces an unsafe incoming request id', async () => {
    const res = await request(app).get('/api/v1/health').set('X-Request-Id', 'bad id with spaces!');
    expect(res.headers['x-request-id']).not.toBe('bad id with spaces!');
  });
});

describe('CORS and origin guard', () => {
  it('allows listed origins with credentials', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:3000');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant CORS to unlisted origins', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('blocks state-changing requests from unlisted origins (CSRF)', async () => {
    const res = await request(app)
      .post('/api/v1/anything')
      .set('Origin', 'http://evil.example')
      .send({});
    expect(res.status).toBe(403);
  });
});

describe('rate limiting', () => {
  it('returns 429 in the standard envelope after the limit is reached', async () => {
    const limited = express();
    limited.use(createRateLimiter({ windowMs: 60_000, limit: 2 }));
    limited.get('/', (_req, res) => res.json({ ok: true }));
    limited.use(errorHandler);

    expect((await request(limited).get('/')).status).toBe(200);
    expect((await request(limited).get('/')).status).toBe(200);
    const blocked = await request(limited).get('/');
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
  });
});
