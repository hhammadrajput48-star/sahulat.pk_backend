import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ROLES, USER_STATUS } from '../../config/constants.js';
import { sendEmail } from '../../integrations/email/index.js';
import { sendSms } from '../../integrations/sms/index.js';
import { User, WorkerProfile, WorkerVerification } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { normalizePkPhone } from '../../validators/common.js';
import { issueOtp, verifyOtp } from './otp.service.js';
import { issueSession, revokeAllSessions } from './session.service.js';

const CHANNELS = {
  email: { field: 'email', flag: 'emailVerified', purpose: 'email_verify' },
  phone: { field: 'phone', flag: 'phoneVerified', purpose: 'phone_verify' },
};

// ---------- helpers ----------

function resolveIdentifier(identifier) {
  const value = identifier.trim();
  return value.includes('@')
    ? { type: 'email', value: value.toLowerCase() }
    : { type: 'phone', value: normalizePkPhone(value) };
}

const failKey = (id) =>
  `login:fail:${createHash('sha256').update(`${id.type}:${id.value}`).digest('hex')}`;

// Compared against when the account does not exist, so response time does not reveal which accounts exist.
let dummyHashPromise;
const dummyHash = () => (dummyHashPromise ??= hashPassword('timing-equalizer-password-1'));

async function deliverCode(channel, to, code, kind) {
  const label = kind === 'verify' ? 'verification' : 'password reset';
  const text = `Your Home Services ${label} code is ${code}. It expires in ${env.OTP_TTL_MINUTES} minutes. Never share this code with anyone.`;
  // Sent in the background: a slow mail server must not make registration or "resend" wait. A failure is
  // logged; the user can press "resend". (In tests the message is captured synchronously.)
  const sending =
    channel === 'email'
      ? sendEmail({ to, subject: `Your ${label} code`, text })
      : sendSms({ to, text });
  sending.catch((err) => logger.error({ err, channel, kind }, 'Could not send the code'));
}

async function rollbackRegistration(userId) {
  const options = { allowHardDelete: true };
  await WorkerVerification.deleteMany({ user: userId }).setOptions(options);
  await WorkerProfile.deleteMany({ user: userId }).setOptions(options);
  await User.deleteOne({ _id: userId }).setOptions(options);
}

// ---------- registration & login ----------

export async function registerUser({ fullName, email, phone, password, role }) {
  const passwordHash = await hashPassword(password);

  let user;
  try {
    user = await User.create({ fullName, email, phone, passwordHash, role });
  } catch (err) {
    if (err?.code === 11000)
      throw AppError.conflict('An account with these details already exists');
    throw err;
  }

  if (role === ROLES.WORKER) {
    try {
      const profile = await WorkerProfile.create({ user: user._id });
      await WorkerVerification.create({ workerProfile: profile._id, user: user._id });
    } catch (err) {
      await rollbackRegistration(user._id);
      throw err;
    }
  }
  return user;
}

export async function loginUser({ identifier, password }, { kv, ip, userAgent }) {
  const id = resolveIdentifier(identifier);
  const key = failKey(id);

  const failures = Number((await kv.get(key)) ?? 0);
  if (failures >= env.LOGIN_MAX_ATTEMPTS) {
    const wait = Math.max(await kv.ttl(key), 1);
    throw new AppError(
      `Too many failed login attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`,
      429,
      { code: 'LOGIN_LOCKED' },
    );
  }

  const user = await User.findOne({ [id.type]: id.value }).select('+passwordHash');
  const passwordOk = await verifyPassword(user?.passwordHash ?? (await dummyHash()), password);

  if (!user || !passwordOk || user.status === USER_STATUS.DELETED) {
    await kv.incr(key, env.LOGIN_LOCK_MINUTES * 60);
    logger.warn({ securityEvent: true, identifierType: id.type }, 'Failed login attempt');
    throw AppError.unauthorized('Invalid credentials', { code: 'INVALID_CREDENTIALS' });
  }
  if (user.status === USER_STATUS.SUSPENDED) {
    throw AppError.forbidden('Your account has been suspended', { code: 'ACCOUNT_SUSPENDED' });
  }

  await kv.del(key);
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  const session = await issueSession(user, { ip, userAgent });
  return { user, ...session };
}

export async function logoutAllDevices(userId) {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  await revokeAllSessions(userId);
}

export async function changePassword(
  userId,
  { currentPassword, newPassword },
  { kv, ip, userAgent },
) {
  const key = `pwchange:fail:${userId}`;
  if (Number((await kv.get(key)) ?? 0) >= env.LOGIN_MAX_ATTEMPTS) {
    throw new AppError('Too many attempts. Please try again later.', 429, { code: 'LOGIN_LOCKED' });
  }

  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw AppError.unauthorized();
  if (!(await verifyPassword(user.passwordHash, currentPassword))) {
    await kv.incr(key, env.LOGIN_LOCK_MINUTES * 60);
    throw AppError.badRequest('Current password is incorrect', {
      code: 'INVALID_CURRENT_PASSWORD',
    });
  }
  if (currentPassword === newPassword) {
    throw AppError.badRequest('New password must be different from the current one');
  }
  await kv.del(key);

  const passwordHash = await hashPassword(newPassword);
  await User.updateOne(
    { _id: userId },
    { $set: { passwordHash, passwordChangedAt: new Date() }, $inc: { tokenVersion: 1 } },
  );
  await revokeAllSessions(userId);

  user.tokenVersion += 1; // this device keeps a fresh session; every other session is now invalid
  const session = await issueSession(user, { ip, userAgent });
  return { user, ...session };
}

// ---------- contact verification ----------

export async function requestVerification(userId, channel, { kv }) {
  const cfg = CHANNELS[channel];
  const user = await User.findById(userId);
  if (!user?.[cfg.field]) throw AppError.badRequest(`There is no ${channel} on this account`);
  if (user[cfg.flag]) throw AppError.conflict(`Your ${channel} is already verified`);

  const code = await issueOtp(kv, {
    purpose: cfg.purpose,
    subject: `${user._id}:${user[cfg.field]}`,
  });
  await deliverCode(channel, user[cfg.field], code, 'verify');
}

export async function confirmVerification(userId, channel, code, { kv }) {
  const cfg = CHANNELS[channel];
  const user = await User.findById(userId);
  if (!user?.[cfg.field]) throw AppError.badRequest(`There is no ${channel} on this account`);
  if (user[cfg.flag]) return user;

  const ok = await verifyOtp(kv, {
    purpose: cfg.purpose,
    subject: `${user._id}:${user[cfg.field]}`,
    code,
  });
  if (!ok) throw AppError.badRequest('Invalid or expired code', { code: 'OTP_INVALID' });

  user[cfg.flag] = true;
  await user.save();
  return user;
}

// ---------- password reset ----------

// Always behaves the same whether or not the account exists, so it cannot be used to discover accounts.
export async function requestPasswordReset({ identifier }, { kv }) {
  const id = resolveIdentifier(identifier);
  const user = await User.findOne({ [id.type]: id.value });
  if (!user || user.status === USER_STATUS.DELETED) return;

  try {
    const code = await issueOtp(kv, {
      purpose: 'password_reset',
      subject: `${user._id}:${id.type}`,
    });
    await deliverCode(id.type, id.value, code, 'reset');
  } catch (err) {
    logger.warn({ err, userId: String(user._id) }, 'Password reset code was not sent');
  }
}

export async function resetPassword({ identifier, code, newPassword }, { kv }) {
  const id = resolveIdentifier(identifier);
  const invalid = () => AppError.badRequest('Invalid or expired code', { code: 'OTP_INVALID' });

  const user = await User.findOne({ [id.type]: id.value });
  if (!user || user.status === USER_STATUS.DELETED) throw invalid();

  const ok = await verifyOtp(kv, {
    purpose: 'password_reset',
    subject: `${user._id}:${id.type}`,
    code,
  });
  if (!ok) throw invalid();

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash: await hashPassword(newPassword),
        passwordChangedAt: new Date(),
        // receiving the code proves control of this contact
        [id.type === 'email' ? 'emailVerified' : 'phoneVerified']: true,
      },
      $inc: { tokenVersion: 1 },
    },
  );
  await revokeAllSessions(user._id);
  await kv.del(failKey(id));
}
