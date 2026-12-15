import mongoose from 'mongoose';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';

// Only a SHA-256 hash of the opaque refresh token is stored, never the token itself. Every token belongs
// to a "family" (one login session): rotating a token creates a new one in the same family, and presenting
// an already-rotated token revokes the whole family (token-theft detection).
const refreshTokenSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true, immutable: true }),
    tokenHash: { type: String, required: true, unique: true, immutable: true },
    family: { type: String, required: true, immutable: true },
    expiresAt: { type: Date, required: true, immutable: true },
    revokedAt: Date,
    replacedBy: ref('RefreshToken'),
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 300 },
  },
  schemaOptions({ hide: ['tokenHash'] }),
);

refreshTokenSchema.index({ user: 1, revokedAt: 1 });
refreshTokenSchema.index({ family: 1 });
// Expired sessions are removed automatically after a 1-day safety margin.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });

export const RefreshToken = defineModel('RefreshToken', refreshTokenSchema);
