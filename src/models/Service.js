import mongoose from 'mongoose';
import { PRICING_TYPE, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const serviceSchema = new mongoose.Schema(
  {
    category: ref('Category', { required: true }),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 120,
      unique: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    description: { type: String, trim: true, maxlength: 1000 },
    pricingType: {
      type: String,
      enum: values(PRICING_TYPE),
      required: true,
      default: PRICING_TYPE.QUOTE_REQUIRED,
    },
    // Indicative starting price only; the final price is always the accepted quote.
    basePricePaisa: paisa(),
    unitLabel: { type: String, trim: true, maxlength: 30 },
    estimatedDurationMinutes: {
      type: Number,
      min: 1,
      max: 60 * 24 * 30,
      validate: Number.isInteger,
    },
    tags: {
      type: [{ type: String, trim: true, lowercase: true, maxlength: 40 }],
      validate: { validator: (a) => a.length <= 15, message: 'Too many tags' },
    },
    isActive: { type: Boolean, default: true },
  },
  schemaOptions(),
);

serviceSchema.index({ category: 1, isActive: 1 });
serviceSchema.index({ name: 'text', description: 'text', tags: 'text' });
serviceSchema.plugin(preventHardDelete);

export const Service = defineModel('Service', serviceSchema);
