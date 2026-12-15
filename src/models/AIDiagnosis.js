import mongoose from 'mongoose';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// One "what is wrong in this photo?" request. The photo itself is NOT kept: it is analysed in memory and
// dropped. Only the short result and token counts are stored, and removed automatically after 30 days.
const aiDiagnosisSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    category: ref('Category'),
    suitable: { type: Boolean, required: true },
    urgency: { type: String, enum: ['low', 'medium', 'high', 'emergency'] },
    summary: { type: String, trim: true, maxlength: 500 },
    detected: { type: [{ type: String, trim: true, maxlength: 60 }], default: [] },
    provider: { type: String, trim: true, maxlength: 40 },
    model: { type: String, trim: true, maxlength: 80 },
    usage: {
      inputTokens: { type: Number, min: 0, default: 0, validate: Number.isInteger },
      outputTokens: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    },
    purgeAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  },
  schemaOptions(),
);

aiDiagnosisSchema.index({ customer: 1, createdAt: -1 });
aiDiagnosisSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
aiDiagnosisSchema.plugin(preventHardDelete);

export const AIDiagnosis = defineModel('AIDiagnosis', aiDiagnosisSchema);
