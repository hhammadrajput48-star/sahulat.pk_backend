import { REFRESH_COOKIE_NAME } from '../../config/constants.js';
import { User } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { clearAuthCookies, setAccessCookie, setRefreshCookie } from '../../utils/cookies.js';
import { sendSuccess } from '../../utils/response.js';
import * as auth from './auth.service.js';
import * as sessions from './session.service.js';

const context = (req) => ({ kv: req.app.locals.kv, ip: req.ip, userAgent: req.get('user-agent') });

function startSession(res, session) {
  setAccessCookie(res, session.accessToken);
  setRefreshCookie(res, session.refreshToken);
}

export async function register(req, res) {
  const user = await auth.registerUser(req.valid.body);
  startSession(res, await sessions.issueSession(user, context(req)));

  // Send the first verification code; a delivery problem must not undo the registration.
  try {
    await auth.requestVerification(user._id, user.email ? 'email' : 'phone', context(req));
  } catch (err) {
    req.log.warn({ err }, 'Verification code was not sent after registration');
  }
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Account created. Please verify your contact details.',
    data: { user },
  });
}

export async function login(req, res) {
  const { user, ...session } = await auth.loginUser(req.valid.body, context(req));
  startSession(res, session);
  return sendSuccess(res, { message: 'Logged in successfully', data: { user } });
}

export async function refresh(req, res) {
  const token = req.cookies?.[REFRESH_COOKIE_NAME];
  if (!token) throw AppError.unauthorized('Invalid or expired session', { code: 'TOKEN_INVALID' });
  try {
    const { user, ...session } = await sessions.rotateSession(token, context(req));
    startSession(res, session);
    return sendSuccess(res, { message: 'Session refreshed', data: { user } });
  } catch (err) {
    clearAuthCookies(res);
    throw err;
  }
}

export async function logout(req, res) {
  const token = req.cookies?.[REFRESH_COOKIE_NAME];
  if (token) await sessions.revokeSessionByToken(token);
  clearAuthCookies(res);
  return sendSuccess(res, { message: 'Logged out' });
}

export async function logoutAll(req, res) {
  await auth.logoutAllDevices(req.user.id);
  clearAuthCookies(res);
  return sendSuccess(res, { message: 'Logged out from all devices' });
}

export async function me(req, res) {
  const user = await User.findById(req.user.id);
  return sendSuccess(res, { data: { user } });
}

export async function changePassword(req, res) {
  const { user, ...session } = await auth.changePassword(req.user.id, req.valid.body, context(req));
  startSession(res, session);
  return sendSuccess(res, {
    message: 'Password changed. Other devices have been logged out.',
    data: { user },
  });
}

export const requestVerification = (channel) => async (req, res) => {
  await auth.requestVerification(req.user.id, channel, context(req));
  return sendSuccess(res, {
    statusCode: 202,
    message: `A verification code was sent to your ${channel}`,
  });
};

export const confirmVerification = (channel) => async (req, res) => {
  const user = await auth.confirmVerification(
    req.user.id,
    channel,
    req.valid.body.code,
    context(req),
  );
  return sendSuccess(res, { message: `Your ${channel} is verified`, data: { user } });
};

export async function forgotPassword(req, res) {
  await auth.requestPasswordReset(req.valid.body, context(req));
  return sendSuccess(res, {
    statusCode: 202,
    message: 'If an account exists for these details, a reset code has been sent.',
  });
}

export async function resetPassword(req, res) {
  await auth.resetPassword(req.valid.body, context(req));
  return sendSuccess(res, { message: 'Password updated. Please log in with your new password.' });
}
