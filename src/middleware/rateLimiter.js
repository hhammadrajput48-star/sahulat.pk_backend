import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { AppError } from '../utils/AppError.js';

// With a Redis client, counters are shared across server instances; without one, they live in memory.
export function createRateLimiter({ windowMs, limit, redis, prefix = 'rl:', keyGenerator }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    ...(redis
      ? { store: new RedisStore({ sendCommand: (...args) => redis.call(...args), prefix }) }
      : {}),
    handler: (_req, _res, next) => next(AppError.tooManyRequests()),
  });
}
