import mongoose from 'mongoose';
import { ADDRESS_LABEL, values } from '../config/enums.js';
import { defineModel, pointSchema, ref, schemaOptions } from './plugins/fields.js';

const addressSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true }),
    label: { type: String, enum: values(ADDRESS_LABEL), default: ADDRESS_LABEL.HOME },
    recipientName: { type: String, trim: true, maxlength: 100 },
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200 },
    area: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true, maxlength: 100, default: 'Karachi' },
    postalCode: { type: String, trim: true, maxlength: 12 },
    location: pointSchema,
    isDefault: { type: Boolean, default: false },
    deletedAt: Date,
  },
  schemaOptions(),
);

addressSchema.index({ user: 1, createdAt: -1 });
// At most one default address per user.
addressSchema.index(
  { user: 1 },
  { unique: true, partialFilterExpression: { isDefault: true }, name: 'one_default_per_user' },
);
addressSchema.index({ location: '2dsphere' });

export const Address = defineModel('Address', addressSchema);
