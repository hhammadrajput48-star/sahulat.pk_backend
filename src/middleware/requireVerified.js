import { AppError } from '../utils/AppError.js';

// For actions that need a confirmed contact (creating bookings, payments, ...). Use after authenticate.
export function requireVerifiedContact(req, _res, next) {
  if (req.user?.emailVerified || req.user?.phoneVerified) return next();
  return next(
    AppError.forbidden('Please verify your email or phone number first', {
      code: 'VERIFICATION_REQUIRED',
    }),
  );
}
