import mongoose from 'mongoose';
import { VERIFICATION_LEVEL, values } from '../config/enums.js';
import { defineModel, maxItems, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const levelChangeSchema = new mongoose.Schema(
  {
    from: { type: String, enum: values(VERIFICATION_LEVEL) },
    to: { type: String, enum: values(VERIFICATION_LEVEL), required: true },
    changedBy: ref('User'),
    reason: { type: String, trim: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// Verification is decided by humans (admins) using identity checks, skills, completed jobs, ratings and
// complaint outcomes. A raw complaint count never auto-verifies anyone.
const workerVerificationSchema = new mongoose.Schema(
  {
    workerProfile: ref('WorkerProfile', { required: true, unique: true }),
    user: ref('User', { required: true }),
    level: {
      type: String,
      enum: values(VERIFICATION_LEVEL),
      default: VERIFICATION_LEVEL.REGISTERED,
    },
    identityVerified: { type: Boolean, default: false },
    skillsVerified: { type: Boolean, default: false },
    reviewer: ref('User'),
    lastReviewedAt: Date,
    internalNotes: { type: String, trim: true, maxlength: 2000, select: false },
    history: { type: [levelChangeSchema], validate: maxItems(100) },
  },
  schemaOptions({ hide: ['internalNotes'] }),
);

workerVerificationSchema.pre('validate', function () {
  const needsIdentity = [VERIFICATION_LEVEL.VERIFIED, VERIFICATION_LEVEL.TRUSTED];
  if (needsIdentity.includes(this.level) && !(this.identityVerified && this.skillsVerified)) {
    this.invalidate('level', 'Verified/Trusted requires identity and skills verification');
  }
});

workerVerificationSchema.index({ level: 1, updatedAt: -1 });
workerVerificationSchema.index({ user: 1 });
workerVerificationSchema.plugin(preventHardDelete);

export const WorkerVerification = defineModel('WorkerVerification', workerVerificationSchema);
