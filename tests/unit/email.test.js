import { afterEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.hoisted(() => vi.fn(async () => ({})));
const createTransport = vi.hoisted(() => vi.fn(() => ({ sendMail })));
vi.mock('nodemailer', () => ({ default: { createTransport } }));

// Tests run with NODE_ENV=test, which captures mail in memory. Switch to development to test the real paths.
async function load(env) {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'development');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('../../src/integrations/email/index.js');
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('email delivery', () => {
  it('without SMTP settings nothing is sent (development prints the message)', async () => {
    const { sendEmail } = await load({ SMTP_HOST: '' });
    await sendEmail({ to: 'a@example.com', subject: 's', text: 't' });
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('with SMTP settings real mail is sent, even in development, with safe timeouts', async () => {
    const { sendEmail } = await load({
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '587',
      SMTP_USER: 'me@gmail.com',
      SMTP_PASS: 'abcd efgh ijkl mnop',
      EMAIL_FROM: '',
    });
    await sendEmail({ to: 'a@example.com', subject: 'Code', text: '123456' });
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        connectionTimeout: 10000,
      }),
    );
    expect(sendMail).toHaveBeenCalledWith({
      from: 'me@gmail.com',
      to: 'a@example.com',
      subject: 'Code',
      text: '123456',
    });
  });

  it('port 465 uses implicit TLS', async () => {
    const { sendEmail } = await load({
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '465',
      EMAIL_FROM: 'noreply@example.com',
    });
    await sendEmail({ to: 'a@example.com', subject: 's', text: 't' });
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ secure: true }));
  });
});
