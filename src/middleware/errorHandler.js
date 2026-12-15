import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';

function normalize(err) {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return AppError.unprocessable('Validation failed', details);
  }
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return AppError.unprocessable('Validation failed', details);
  }
  if (err instanceof mongoose.Error.CastError) return AppError.badRequest('Invalid identifier');
  if (err?.code === 11000) return AppError.conflict();
  if (err?.name === 'TokenExpiredError') return AppError.unauthorized('Session expired');
  if (err?.name === 'JsonWebTokenError' || err?.name === 'NotBeforeError') {
    return AppError.unauthorized('Invalid session');
  }
  if (err?.type === 'entity.too.large') return new AppError('Request body too large', 413);
  if (err?.type === 'entity.parse.failed') return AppError.badRequest('Malformed JSON body');
  return null;
}

export function errorHandler(err, req, res, _next) {
  if (res.headersSent) return _next(err);

  const log = req.log ?? logger;
  const known = normalize(err);
  const appError = known ?? new AppError('Internal server error', 500, { code: 'INTERNAL_ERROR' });

  if (appError.statusCode >= 500) {
    log.error({ err }, 'Unhandled error');
  } else if (appError.statusCode === 401 || appError.statusCode === 403) {
    log.warn({ securityEvent: true, code: appError.code, path: req.originalUrl }, appError.message);
  }

  const body = { success: false, message: appError.message, requestId: req.id };
  if (appError.code) body.code = appError.code;
  if (appError.details) body.errors = appError.details;
  if (!env.isProd && appError.statusCode >= 500) body.stack = err?.stack;

  return res.status(appError.statusCode).json(body);
}

export function notFoundHandler(req, _res, next) {
  next(AppError.notFound(`Route not found: ${req.method} ${req.path}`));
}
