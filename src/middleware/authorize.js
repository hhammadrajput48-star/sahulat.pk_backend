import { AppError } from '../utils/AppError.js';

// Usage: router.get('/x', authenticate, authorize(ROLES.ADMIN), handler)
// The allowed roles are attached to the function (meta) so the API documentation and the security tests can
// read them; they have no effect at runtime.
export const authorize = (...allowedRoles) => {
  const middleware = (req, _res, next) => {
    if (!req.user) return next(AppError.unauthorized());
    if (!allowedRoles.includes(req.user.role)) return next(AppError.forbidden());
    return next();
  };
  middleware.meta = { roles: allowedRoles };
  return middleware;
};
