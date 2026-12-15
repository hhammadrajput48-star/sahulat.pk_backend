import { createHash, randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { USER_STATUS } from '../../config/constants.js';
import { RefreshToken, User } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { signAccessToken } from '../../utils/tokens.js';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// A refresh token that was rotated a moment ago may still arrive from a second browser tab; within this
// window it is just rejected. After it, reuse is treated as theft and the whole session family is revoked.
const REUSE_GRACE_MS = 10_000;

const invalidSession = () =>
  AppError.unauthorized('Invalid or expired session', { code: 'TOKEN_INVALID' });

export async function issueSession(user, { ip, userAgent, family } = {}) {
  const refreshToken = randomBytes(32).toString('base64url');
  const record = await RefreshToken.create({
    user: user._id,
    tokenHash: sha256(refreshToken),
    family: family ?? randomUUID(),
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    ip,
    userAgent: userAgent?.slice(0, 300),
  });
  const accessToken = signAccessToken({
    id: user._id,
    role: user.role,
    tokenVersion: user.tokenVersion,
  });
  return { accessToken, refreshToken, recordId: record._id };
}

export async function rotateSession(rawToken, { ip, userAgent } = {}) {
  const tokenHash = sha256(rawToken);
  const now = new Date();

  // Atomic: exactly one concurrent request can consume a given refresh token.
  const current = await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null, expiresAt: mongoose.trusted({ $gt: now }) },
    { $set: { revokedAt: now } },
  );

  if (!current) {
    const known = await RefreshToken.findOne({ tokenHash });
    if (known?.revokedAt && now - known.revokedAt > REUSE_GRACE_MS) {
      await revokeFamily(known.family);
      logger.warn(
        { securityEvent: true, userId: String(known.user), family: known.family },
        'Refresh token reuse detected; session family revoked',
      );
    }
    throw invalidSession();
  }

  const user = await User.findById(current.user).select('role status tokenVersion');
  if (!user || user.status === USER_STATUS.DELETED || user.status === USER_STATUS.SUSPENDED) {
    await revokeFamily(current.family);
    throw invalidSession();
  }

  const session = await issueSession(user, { ip, userAgent, family: current.family });
  await RefreshToken.updateOne({ _id: current._id }, { $set: { replacedBy: session.recordId } });
  return { ...session, user };
}

export async function revokeFamily(family) {
  await RefreshToken.updateMany({ family, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

export async function revokeSessionByToken(rawToken) {
  const record = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });
  if (record) await revokeFamily(record.family);
}

export async function revokeAllSessions(userId) {
  await RefreshToken.updateMany(
    { user: userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}
