import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('environment validation', () => {
  it('loads a valid configuration', async () => {
    const { env } = await import('../../src/config/env.js');
    expect(env.PORT).toBe(5000);
    expect(env.CLIENT_URL).toEqual(['http://localhost:3000']);
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('fails at startup when JWT_SECRET is too short', async () => {
    vi.stubEnv('JWT_SECRET', 'short');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/JWT_SECRET/);
  });

  it('fails when MONGODB_URI is missing', async () => {
    vi.stubEnv('MONGODB_URI', '');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/MONGODB_URI/);
  });

  it('requires https client origins in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/CLIENT_URL/);
  });

  it('does not leak secret values in the error message', async () => {
    vi.stubEnv('JWT_SECRET', 'short-secret-value');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.not.toThrow(/short-secret-value/);
  });

  it('production must choose a storage driver explicitly, and cloudinary needs its credentials', async () => {
    for (const [key, value] of Object.entries({
      NODE_ENV: 'production',
      CLIENT_URL: 'https://example.com',
      SMTP_HOST: 'smtp.example.com',
      EMAIL_FROM: 'noreply@example.com',
      VIRUS_SCAN: 'clamav',
    })) {
      vi.stubEnv(key, value);
    }
    vi.stubEnv('STORAGE_DRIVER', ''); // the test setup pins it to "local"; empty means "not chosen"
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/STORAGE_DRIVER/);

    vi.stubEnv('STORAGE_DRIVER', 'cloudinary');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/CLOUDINARY_API_SECRET/);

    vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'demo');
    vi.stubEnv('CLOUDINARY_API_KEY', 'key');
    vi.stubEnv('CLOUDINARY_API_SECRET', 'secret');
    vi.resetModules();
    const { env } = await import('../../src/config/env.js');
    expect(env.storageDriver).toBe('cloudinary');
  });
});

describe('virus scan, JazzCash and Twilio settings', () => {
  const prod = {
    NODE_ENV: 'production',
    CLIENT_URL: 'https://example.com',
    SMTP_HOST: 'smtp.example.com',
    EMAIL_FROM: 'noreply@example.com',
    STORAGE_DRIVER: 'local',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  const load = async (extra) => {
    vi.resetModules();
    for (const [k, v] of Object.entries({ ...prod, ...extra })) vi.stubEnv(k, v);
    return import('../../src/config/env.js');
  };

  it('production must choose virus scanning, and "off" is refused', async () => {
    vi.stubEnv('VIRUS_SCAN', '');
    await expect(load({})).rejects.toThrow(/VIRUS_SCAN/);
    await expect(load({ VIRUS_SCAN: 'off' })).rejects.toThrow(/VIRUS_SCAN/);
    // explicit testing-only opt-in
    const off = await load({ VIRUS_SCAN: 'off', ALLOW_UNSCANNED_UPLOADS: 'true' });
    expect(off.env.VIRUS_SCAN).toBe('off');
    await expect(load({ VIRUS_SCAN: 'clamav', ALLOW_UNSCANNED_UPLOADS: 'true' })).rejects.toThrow(
      /ALLOW_UNSCANNED_UPLOADS/,
    );
    const { env } = await load({ VIRUS_SCAN: 'clamav' });
    expect(env.VIRUS_SCAN).toBe('clamav');
  });

  it('jazzcash needs every merchant value and the public API address', async () => {
    await expect(load({ VIRUS_SCAN: 'clamav', PAYMENT_PROVIDER: 'jazzcash' })).rejects.toThrow(
      /JAZZCASH_MERCHANT_ID/,
    );
    const { env } = await load({
      VIRUS_SCAN: 'clamav',
      PAYMENT_PROVIDER: 'jazzcash',
      JAZZCASH_MERCHANT_ID: 'MC1234',
      JAZZCASH_PASSWORD: 'pw-1234',
      JAZZCASH_INTEGRITY_SALT: 'salt-12345',
      JAZZCASH_CHECKOUT_URL: 'https://pay.example.test/checkout',
      API_PUBLIC_URL: 'https://api.example.com',
    });
    expect(env.paymentProvider).toBe('jazzcash');
  });

  it('a Twilio token needs the public API address', async () => {
    vi.stubEnv('API_PUBLIC_URL', ''); // the test setup pins one; empty means "not set"
    await expect(load({ VIRUS_SCAN: 'clamav', TWILIO_AUTH_TOKEN: 'x'.repeat(32) })).rejects.toThrow(
      /API_PUBLIC_URL/,
    );
  });
});

describe('test isolation', () => {
  it('tests never read the developer .env and never use real services', async () => {
    const { env } = await import('../../src/config/env.js');
    expect(process.env.SKIP_DOTENV).toBe('true');
    expect(env.storageDriver).toBe('local');
    expect(env.CLOUDINARY_API_SECRET).toBeUndefined();
    expect(env.MONGODB_URI).toBe('mongodb://127.0.0.1:27017');
    expect(env.SMTP_HOST).toBeUndefined();
  });
});

describe('payment environment rules', () => {
  it('refuses the sandbox payment provider in production', async () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'sandbox');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CLIENT_URL', 'https://sahulat.example');
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('EMAIL_FROM', 'no-reply@example.com');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/PAYMENT_PROVIDER/);
  });

  it('rejects a DATA_ENCRYPTION_KEY that is not 32 bytes', async () => {
    vi.stubEnv('DATA_ENCRYPTION_KEY', 'c2hvcnQ=');
    vi.resetModules();
    await expect(import('../../src/config/env.js')).rejects.toThrow(/DATA_ENCRYPTION_KEY/);
  });
});
