import mongoose from 'mongoose';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80, unique: true },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      unique: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    description: { type: String, trim: true, maxlength: 500 },
    icon: { type: String, trim: true, maxlength: 100 },
    parent: ref('Category'),
    isActive: { type: Boolean, default: true },
    supportsEmergency: { type: Boolean, default: false },
    supportsProjects: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  schemaOptions(),
);

categorySchema.index({ isActive: 1, sortOrder: 1 });
categorySchema.index({ parent: 1 });
categorySchema.plugin(preventHardDelete);

export const Category = defineModel('Category', categorySchema);
