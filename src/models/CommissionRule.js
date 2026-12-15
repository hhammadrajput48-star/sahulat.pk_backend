import mongoose from 'mongoose';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// Admin-managed commission settings. Rules are versioned by effectiveFrom, so changing the rate never
// rewrites old bookings: each booking snapshots its rate in a Commission record.
const commissionRuleSchema = new mongoose.Schema(
  {
    category: ref('Category'), // null = default rule for all categories
    rateBps: { type: Number, required: true, min: 0, max: 5000, validate: Number.isInteger }, // 1000 = 10%
    effectiveFrom: { type: Date, required: true },
    isActive: { type: Boolean, default: true },
    createdBy: ref('User', { required: true }),
    note: { type: String, trim: true, maxlength: 300 },
  },
  schemaOptions(),
);

commissionRuleSchema.index({ category: 1, isActive: 1, effectiveFrom: -1 });
commissionRuleSchema.plugin(preventHardDelete);

export const CommissionRule = defineModel('CommissionRule', commissionRuleSchema);
