import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// CSRF defence in depth (on top of SameSite cookies): browsers always attach Origin on
// state-changing cross-site requests, so a foreign Origin is rejected outright.
// The ONE exception: the customer's browser coming back from a payment gateway's own page carries the gateway's
// Origin. That route sets no cookies and trusts nothing without the gateway's signature.
const SIGNED_RETURN_PATH = '/api/v1/payments/return';

export function originGuard(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.method === 'POST' && req.path === SIGNED_RETURN_PATH) return next();
  const origin = req.get('origin');
  if (origin && !env.CLIENT_URL.includes(origin)) {
    return next(AppError.forbidden('Origin not allowed', { code: 'ORIGIN_NOT_ALLOWED' }));
  }
  return next();
}
