import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const fakeRes = () => ({
  headersSent: false,
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});
const fakeReq = () => ({ id: 'req-12345678', originalUrl: '/x', log: { warn() {}, error() {} } });

describe('errorHandler', () => {
  it('hides stack traces and internal messages in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CLIENT_URL', 'https://example.com');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('VIRUS_SCAN', 'clamav');
    vi.stubEnv('EMAIL_FROM', 'noreply@example.com');
    vi.resetModules();
    const { errorHandler } = await import('../../src/middleware/errorHandler.js');
    const res = fakeRes();
    errorHandler(
      new Error('connection string mongodb://user:pass@host failed'),
      fakeReq(),
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(500);
    expect(res.body.message).toBe('Internal server error');
    expect(res.body.stack).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('mongodb://');
  });

  it('maps duplicate key errors to 409 without exposing the values', async () => {
    const { errorHandler } = await import('../../src/middleware/errorHandler.js');
    const res = fakeRes();
    errorHandler({ code: 11000, keyValue: { email: 'a@b.com' } }, fakeReq(), res, vi.fn());
    expect(res.statusCode).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('a@b.com');
  });

  it('maps JWT errors to 401', async () => {
    const { errorHandler } = await import('../../src/middleware/errorHandler.js');
    const res = fakeRes();
    errorHandler({ name: 'TokenExpiredError' }, fakeReq(), res, vi.fn());
    expect(res.statusCode).toBe(401);
  });
});
