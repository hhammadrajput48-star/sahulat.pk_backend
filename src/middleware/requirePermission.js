import { AppError } from '../utils/AppError.js';
import { adminHas } from '../utils/permissions.js';

// Admin endpoints: the user must be an admin AND hold one of the listed permissions (or "super").
// Enforced on the server for every request; hiding buttons in the frontend is never relied upon.
// The permissions are attached to the function (meta) for the API documentation and security tests only.
export const requirePermission = (...permissions) => {
  const middleware = (req, _res, next) => {
    if (!req.user) return next(AppError.unauthorized());
    if (adminHas(req.user, ...permissions)) return next();
    return next(AppError.forbidden('Your admin account lacks the required permission'));
  };
  middleware.meta = { permissions };
  return middleware;
};
