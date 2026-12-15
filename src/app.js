import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { originGuard } from './middleware/originGuard.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createApiRouter } from './routes/index.js';
import { createMemoryScheduler } from './queues/scheduler.js';
import { createMemoryKv, createRedisKv } from './utils/kv.js';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export function createApp({ redis, kv, authRateLimit, apiRateLimit, emergencyScheduler } = {}) {
  const app = express();
  app.locals.redis = redis;
  // BullMQ in production; an in-memory recorder when none is given (tests).
  app.locals.emergencyScheduler = emergencyScheduler ?? createMemoryScheduler();
  app.locals.kv = kv ?? (redis ? createRedisKv(redis) : createMemoryKv());
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || env.CLIENT_URL.includes(origin)),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use(originGuard);
  app.use(cookieParser(env.COOKIE_SECRET));
  // Gateway webhooks need the untouched raw bytes to verify their signature, so this path must be
  // registered BEFORE express.json (which would parse and discard the raw body).
  app.use('/api/v1/payments/webhook', express.raw({ type: () => true, limit: '100kb' }));
  app.use('/api/v1/payments/return', express.raw({ type: () => true, limit: '100kb' }));
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));

  app.use(
    '/api',
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: apiRateLimit?.limit ?? env.API_RATE_LIMIT_MAX,
      redis,
      prefix: 'rl:api:',
    }),
  );
  const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: authRateLimit?.limit ?? env.AUTH_RATE_LIMIT_MAX,
    redis,
    prefix: 'rl:auth:',
  });
  // Uploads are limited per logged-in user (not per IP), so one user cannot exhaust everybody's allowance.
  const uploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.UPLOAD_RATE_LIMIT_MAX,
    redis,
    prefix: 'rl:upload:',
    keyGenerator: (req) => req.user.id,
  });
  // At most 10 emergency requests per user per 15 minutes (on top of the one-active-request rule).
  const emergencyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    redis,
    prefix: 'rl:emergency:',
    keyGenerator: (req) => req.user.id,
  });
  // Payment actions are limited per logged-in customer.
  const paymentLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    redis,
    prefix: 'rl:payment:',
    keyGenerator: (req) => req.user.id,
  });
  // AI calls cost money: limited per logged-in customer.
  const aiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 12,
    redis,
    prefix: 'rl:ai:',
    keyGenerator: (req) => req.user.id,
  });
  // Chat actions are limited per logged-in user (typing in a conversation is fast, flooding is not).
  const chatLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    redis,
    prefix: 'rl:chat:',
    keyGenerator: (req) => req.user.id,
  });
  app.use(
    '/api/v1',
    createApiRouter({
      authLimiter,
      uploadLimiter,
      emergencyLimiter,
      paymentLimiter,
      chatLimiter,
      aiLimiter,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
