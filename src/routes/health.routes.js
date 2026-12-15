import { Router } from 'express';
import { isDatabaseReady } from '../config/db.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/AppError.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => sendSuccess(res, { message: 'OK', data: { status: 'up' } }));

healthRouter.get('/ready', (req, res) => {
  const checks = {
    database: isDatabaseReady(),
    redis: req.app.locals.redis ? req.app.locals.redis.status === 'ready' : false,
  };
  if (!checks.database || !checks.redis) {
    throw new AppError('Service not ready', 503, { code: 'NOT_READY', details: checks });
  }
  return sendSuccess(res, { message: 'Ready', data: checks });
});
