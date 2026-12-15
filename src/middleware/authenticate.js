import { ACCESS_COOKIE_NAME, USER_STATUS } from '../config/constants.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';

function extractToken(req) {
  const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
  if (cookieToken) return cookieToken;
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

// Identity always comes from a verified token + a fresh DB check, never from request input.
// Shared by the HTTP middleware and the Socket.IO handshake so both apply exactly the same rules.
export async function resolveUserFromToken(token) {
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw AppError.unauthorized('Invalid or expired session', { code: 'TOKEN_INVALID' });
  }

  const user = await User.findById(payload.sub)
    .select('role status tokenVersion emailVerified phoneVerified adminPermissions')
    .lean();
  // tokenVersion mismatch means the user logged out everywhere / password changed: token is revoked.
  if (!user || user.status === USER_STATUS.DELETED || user.tokenVersion !== payload.tv) {
    throw AppError.unauthorized('Invalid or expired session', { code: 'TOKEN_INVALID' });
  }
  if (user.status === USER_STATUS.SUSPENDED) {
    throw AppError.forbidden('Your account has been suspended', { code: 'ACCOUNT_SUSPENDED' });
  }

  return {
    user: {
      id: String(user._id),
      role: user.role,
      status: user.status,
      emailVerified: Boolean(user.emailVerified),
      phoneVerified: Boolean(user.phoneVerified),
      adminPermissions: user.adminPermissions ?? [],
    },
    tokenVersion: user.tokenVersion,
    expiresAt: payload.exp * 1000,
  };
}

export async function authenticate(req, _res, next) {
  const token = extractToken(req);
  if (!token) throw AppError.unauthorized();
  req.user = (await resolveUserFromToken(token)).user;
  next();
}
