import mongoose from 'mongoose';
import { CALL_STATUS, values } from '../config/enums.js';
import { defineModel, fileRefSchema, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// Metadata for each voice call attempt. A call cannot be recorded without the customer's consent.
const aiCallLogSchema = new mongoose.Schema(
  {
    conversation: ref('AIConversation', { required: true, immutable: true }),
    customer: ref('User', { required: true, immutable: true }),
    consentGivenAt: { type: Date, required: true },
    providerCallId: { type: String, trim: true, maxlength: 120 },
    phoneLast4: { type: String, match: /^\d{4}$/ },
    status: { type: String, enum: values(CALL_STATUS), default: CALL_STATUS.QUEUED },
    attempt: { type: Number, default: 1, min: 1, max: 10, validate: Number.isInteger },
    maxAttempts: { type: Number, default: 3, min: 1, max: 10, validate: Number.isInteger },
    nextRetryAt: Date,
    startedAt: Date,
    endedAt: Date,
    durationSeconds: { type: Number, min: 0, validate: Number.isInteger },
    failureReason: { type: String, trim: true, maxlength: 300 },
    recording: { type: fileRefSchema, select: false },
    // One logical call request is created once, even if the API call is retried.
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 100, immutable: true },
    purgeAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  },
  schemaOptions({ hide: ['recording', 'providerCallId'] }),
);

aiCallLogSchema.pre('validate', function () {
  if (this.attempt > this.maxAttempts)
    this.invalidate('attempt', 'attempt cannot exceed maxAttempts');
});

aiCallLogSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });
aiCallLogSchema.index({ conversation: 1, attempt: 1 });
aiCallLogSchema.index(
  { providerCallId: 1 },
  { unique: true, partialFilterExpression: { providerCallId: { $type: 'string' } } },
);
aiCallLogSchema.index({ status: 1, nextRetryAt: 1 });
aiCallLogSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
aiCallLogSchema.plugin(preventHardDelete);

export const AICallLog = defineModel('AICallLog', aiCallLogSchema);
