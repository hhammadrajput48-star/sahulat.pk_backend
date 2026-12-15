import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as c from './auth.controller.js';
import * as v from './auth.validators.js';

export function createAuthRouter({ authLimiter }) {
  const r = Router();

  r.post('/register', authLimiter, validate({ body: v.registerBody }), c.register);
  r.post('/login', authLimiter, validate({ body: v.loginBody }), c.login);
  r.post('/refresh', authLimiter, c.refresh);
  r.post('/logout', c.logout);
  r.post('/logout-all', authenticate, c.logoutAll);
  r.get('/me', authenticate, c.me);
  r.post(
    '/change-password',
    authLimiter,
    authenticate,
    validate({ body: v.changePasswordBody }),
    c.changePassword,
  );

  r.post('/verify-email/request', authLimiter, authenticate, c.requestVerification('email'));
  r.post(
    '/verify-email/confirm',
    authLimiter,
    authenticate,
    validate({ body: v.codeBody }),
    c.confirmVerification('email'),
  );
  r.post('/verify-phone/request', authLimiter, authenticate, c.requestVerification('phone'));
  r.post(
    '/verify-phone/confirm',
    authLimiter,
    authenticate,
    validate({ body: v.codeBody }),
    c.confirmVerification('phone'),
  );

  r.post('/password/forgot', authLimiter, validate({ body: v.forgotBody }), c.forgotPassword);
  r.post('/password/reset', authLimiter, validate({ body: v.resetBody }), c.resetPassword);
  return r;
}
