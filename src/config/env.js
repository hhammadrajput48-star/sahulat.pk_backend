import dotenv from 'dotenv';
import { z } from 'zod';

// Tests set SKIP_DOTENV so they can never read a developer's real .env (Atlas, Cloudinary, SMTP ...).
if (process.env.SKIP_DOTENV !== 'true') dotenv.config({ quiet: true });

const originList = z.string().transform((value, ctx) => {
  const origins = [];
  for (const raw of value.split(',')) {
    const item = raw.trim();
    if (!item) continue;
    try {
      origins.push(new URL(item).origin);
    } catch {
      ctx.addIssue({ code: 'custom', message: `"${item}" is not a valid origin URL` });
      return z.NEVER;
    }
  }
  if (origins.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'At least one origin is required' });
    return z.NEVER;
  }
  return origins;
});

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
    MONGODB_DB_NAME: z.string().min(1).default('home_services_platform'),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, 'must start with redis:// or rediss://'),

    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    COOKIE_SECRET: z.string().min(32, 'must be at least 32 characters'),
    ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    JWT_ISSUER: z.string().min(1).default('home-services-platform'),
    JWT_AUDIENCE: z.string().min(1).default('home-services-clients'),

    CLIENT_URL: originList,
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    COOKIE_DOMAIN: z.string().optional(),
    JSON_BODY_LIMIT: z.string().default('100kb'),

    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(600).default(60),
    LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(240).default(15),
    // File storage. In production the driver must be chosen explicitly (no silent default).
    STORAGE_DRIVER: z.enum(['local', 'cloudinary']).optional(),
    UPLOAD_DIR: z.string().min(1).default('./storage'),
    FILE_MAX_IMAGE_MB: z.coerce.number().min(0.1).max(20).default(5),
    FILE_MAX_DOC_MB: z.coerce.number().min(0.1).max(25).default(10),
    FILE_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_API_KEY: z.string().optional(),
    CLOUDINARY_API_SECRET: z.string().optional(),

    // false = this process only serves the API and enqueues jobs; run another process with RUN_WORKERS=true
    // to process them (lets the API and the background workers scale separately).
    RUN_WORKERS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),

    // Emergency dispatch. Fees are placeholders: set the real business values in .env.
    EMERGENCY_VISIT_FEE_PAISA: z.coerce.number().int().min(0).max(100_000_000).default(50_000),
    EMERGENCY_SURCHARGE_PAISA: z.coerce.number().int().min(0).max(100_000_000).default(50_000),
    EMERGENCY_WAVE_SIZE: z.coerce.number().int().min(1).max(10).default(3),
    EMERGENCY_WORKER_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(300).default(60),
    EMERGENCY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
    EMERGENCY_INITIAL_RADIUS_KM: z.coerce.number().min(1).max(100).default(5),
    EMERGENCY_MAX_RADIUS_KM: z.coerce.number().min(1).max(200).default(25),
    EMERGENCY_SEARCH_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
    EMERGENCY_RETRY_DELAY_SECONDS: z.coerce.number().int().min(0).max(300).default(10),

    // Used only when no CommissionRule applies. 1000 basis points = 10%.
    COMMISSION_DEFAULT_BPS: z.coerce.number().int().min(0).max(5000).default(1000),

    // Payments. "sandbox" is for development/testing only (refused in production); "jazzcash" is the real
    // gateway adapter and needs the merchant values below from your JazzCash merchant portal.
    PAYMENT_PROVIDER: z.enum(['sandbox', 'jazzcash']).optional(),
    // Public https address of THIS API (what gateways and Twilio can reach), without a trailing slash.
    API_PUBLIC_URL: z
      .url()
      .transform((v) => v.replace(/\/+$/, ''))
      .optional(),
    JAZZCASH_MERCHANT_ID: z.string().min(3).max(50).optional(),
    JAZZCASH_PASSWORD: z.string().min(3).max(100).optional(),
    JAZZCASH_INTEGRITY_SALT: z.string().min(8).max(200).optional(),
    // The page-redirection URL from JazzCash's documentation for your account (sandbox and live differ).
    JAZZCASH_CHECKOUT_URL: z.url().optional(),
    // pp_ResponseCode values that mean "paid" / "still undecided". Confirm both lists in the JazzCash sandbox.
    // How the secure hash string is built. Confirm in the JazzCash sandbox (values = salt&v1&v2, pairs = salt&k1=v1&k2=v2).
    JAZZCASH_HASH_FORMAT: z.enum(['values', 'pairs']).default('values'),
    JAZZCASH_SUCCESS_CODES: z.string().default('000,121'),
    JAZZCASH_PENDING_CODES: z.string().default('124,157'),
    PAYMENT_WEBHOOK_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
    PAYMENT_ORDER_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
    PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),
    PAYOUT_MIN_PAISA: z.coerce.number().int().min(100).max(100_000_000).default(50_000),
    // 32 random bytes, base64 (generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))").
    // Encrypts payout account numbers at rest. Never reuse JWT_SECRET for this.
    DATA_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64 encoded')
      .optional(),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
    API_RATE_LIMIT_MAX: z.coerce.number().int().min(50).default(600),

    // Virus scanning of uploads. "clamav" talks to a clamd daemon over TCP (see docker-compose); an upload is
    // refused when the scanner finds a virus OR cannot be reached. Must be chosen explicitly in production.
    VIRUS_SCAN: z.enum(['off', 'clamav']).optional(),
    // TESTING ONLY. Lets production run with VIRUS_SCAN=off (no scanner). Uploaded files are then NOT checked for
    // viruses, so never use this for real customers. Must be the exact word "true".
    ALLOW_UNSCANNED_UPLOADS: z.enum(['true', 'false']).default('false'),
    CLAMAV_HOST: z.string().min(1).default('127.0.0.1'),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
    CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),

    // Phone-call assistant (Twilio). Customers call your Twilio number; Twilio posts each step to this API.
    // The auth token is only used to verify that a request really came from Twilio.
    TWILIO_AUTH_TOKEN: z.string().min(20).optional(),
    // Speech recognition + voice language. Check in Twilio's docs that your language is supported (e.g. ur-PK).
    TWILIO_VOICE_LANGUAGE: z.string().min(2).max(12).default('en-US'),

    // AI. "mock" is a fake provider for development/tests only (refused in production); "anthropic" calls the
    // Claude API from the server. The API key never leaves the backend.
    AI_PROVIDER: z.enum(['mock', 'anthropic', 'gemini']).optional(),
    ANTHROPIC_API_KEY: z.string().min(20).optional(),
    GEMINI_API_KEY: z.string().min(20).optional(),
    // Check the current model name in Google AI Studio if requests fail with 404.
    GEMINI_MODEL: z.string().min(3).max(80).default('gemini-2.5-flash'),
    AI_MODEL: z.string().min(3).max(80).default('claude-sonnet-5-5'),
    AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(60_000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(8_000).default(2_000),
    AI_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(1).max(500).default(20),

    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.EMERGENCY_MAX_RADIUS_KM < cfg.EMERGENCY_INITIAL_RADIUS_KM) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMERGENCY_MAX_RADIUS_KM'],
        message: 'must be at least EMERGENCY_INITIAL_RADIUS_KM',
      });
    }
    if (cfg.JWT_SECRET === cfg.COOKIE_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECRET'],
        message: 'must differ from JWT_SECRET',
      });
    }
    if (cfg.COOKIE_SAME_SITE === 'none' && cfg.NODE_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SAME_SITE'],
        message: '"none" requires Secure cookies, which are only enabled in production',
      });
    }
    if (cfg.NODE_ENV === 'production' && !cfg.STORAGE_DRIVER) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_DRIVER'],
        message: 'is required in production (local or cloudinary)',
      });
    }
    if (cfg.STORAGE_DRIVER === 'cloudinary') {
      for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
        if (!cfg[key])
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when STORAGE_DRIVER=cloudinary',
          });
      }
    }
    if (cfg.NODE_ENV === 'production' && cfg.PAYMENT_PROVIDER === 'sandbox') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message: 'the sandbox provider is not allowed in production',
      });
    }
    if (cfg.PAYMENT_PROVIDER === 'jazzcash') {
      for (const key of [
        'JAZZCASH_MERCHANT_ID',
        'JAZZCASH_PASSWORD',
        'JAZZCASH_INTEGRITY_SALT',
        'JAZZCASH_CHECKOUT_URL',
        'API_PUBLIC_URL',
      ]) {
        if (!cfg[key])
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when PAYMENT_PROVIDER=jazzcash',
          });
      }
    }
    if (cfg.ALLOW_UNSCANNED_UPLOADS === 'true' && cfg.VIRUS_SCAN !== 'off') {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_UNSCANNED_UPLOADS'],
        message: 'only makes sense together with VIRUS_SCAN=off',
      });
    }
    if (cfg.NODE_ENV === 'production' && !cfg.VIRUS_SCAN) {
      ctx.addIssue({
        code: 'custom',
        path: ['VIRUS_SCAN'],
        message: 'is required in production (clamav)',
      });
    }
    if (
      cfg.NODE_ENV === 'production' &&
      cfg.VIRUS_SCAN === 'off' &&
      cfg.ALLOW_UNSCANNED_UPLOADS !== 'true'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['VIRUS_SCAN'],
        message: 'must be "clamav" in production',
      });
    }
    if (cfg.TWILIO_AUTH_TOKEN && !cfg.API_PUBLIC_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_PUBLIC_URL'],
        message:
          'is required when TWILIO_AUTH_TOKEN is set (Twilio signs requests for this exact URL)',
      });
    }
    if (
      cfg.NODE_ENV === 'production' &&
      cfg.PAYMENT_PROVIDER &&
      cfg.PAYMENT_PROVIDER !== 'jazzcash' &&
      !cfg.PAYMENT_WEBHOOK_SECRET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_WEBHOOK_SECRET'],
        message: 'is required in production when a payment provider is set',
      });
    }
    if (cfg.NODE_ENV === 'production' && cfg.AI_PROVIDER === 'mock') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER'],
        message: 'the mock provider is not allowed in production',
      });
    }
    if (cfg.AI_PROVIDER === 'gemini' && !cfg.GEMINI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'is required when AI_PROVIDER=gemini',
      });
    }
    if (cfg.AI_PROVIDER === 'anthropic' && !cfg.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'is required when AI_PROVIDER=anthropic',
      });
    }
    if (cfg.NODE_ENV === 'production' && !cfg.DATA_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATA_ENCRYPTION_KEY'],
        message: 'is required in production',
      });
    }
    if (cfg.NODE_ENV === 'production') {
      for (const key of ['SMTP_HOST', 'EMAIL_FROM']) {
        if (!cfg[key])
          ctx.addIssue({ code: 'custom', path: [key], message: 'is required in production' });
      }
    }
    if (cfg.NODE_ENV === 'production' && cfg.CLIENT_URL.some((o) => !o.startsWith('https://'))) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_URL'],
        message: 'must use https in production',
      });
    }
  });

function loadEnv() {
  // Empty strings in .env (e.g. COOKIE_DOMAIN=) are treated as "not set".
  const source = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const cfg = result.data;
  return Object.freeze({
    ...cfg,
    isProd: cfg.NODE_ENV === 'production',
    isTest: cfg.NODE_ENV === 'test',
    isDev: cfg.NODE_ENV === 'development',
    storageDriver: cfg.STORAGE_DRIVER ?? 'local',
    // Non-production defaults to the sandbox gateway; production has none until a real adapter is configured.
    paymentProvider:
      cfg.PAYMENT_PROVIDER ?? (cfg.NODE_ENV === 'production' ? undefined : 'sandbox'),
    // With an API key the real provider is used; otherwise non-production falls back to the mock.
    aiProvider:
      cfg.AI_PROVIDER ??
      (cfg.GEMINI_API_KEY
        ? 'gemini'
        : cfg.ANTHROPIC_API_KEY
          ? 'anthropic'
          : cfg.NODE_ENV === 'production'
            ? undefined
            : 'mock'),
  });
}

export const env = loadEnv();
