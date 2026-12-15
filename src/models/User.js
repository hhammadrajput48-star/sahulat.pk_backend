import mongoose from 'mongoose';
import { ROLE_VALUES, ROLES, USER_STATUS, USER_STATUS_VALUES } from '../config/constants.js';
import { ADMIN_PERMISSION, values } from '../config/enums.js';
import { defineModel, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      unique: true,
      sparse: true,
    },
    phone: {
      type: String,
      trim: true,
      unique: true,
      sparse: true,
      match: [/^\+92\d{10}$/, 'Phone must look like +923001234567'],
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLE_VALUES, required: true },
    status: { type: String, enum: USER_STATUS_VALUES, default: USER_STATUS.ACTIVE },
    statusReason: { type: String, trim: true, maxlength: 500 },
    emailVerified: { type: Boolean, default: false },
    phoneVerified: { type: Boolean, default: false },
    // Granular admin permissions, enforced server-side (only meaningful for role = admin).
    adminPermissions: {
      type: [{ type: String, enum: values(ADMIN_PERMISSION) }],
      default: undefined,
    },
    tokenVersion: { type: Number, default: 0 },
    failedLoginAttempts: { type: Number, default: 0, min: 0 },
    lockUntil: Date,
    passwordChangedAt: Date,
    lastLoginAt: Date,
    deletedAt: Date,
  },
  schemaOptions({
    hide: ['passwordHash', 'tokenVersion', 'failedLoginAttempts', 'lockUntil', 'passwordChangedAt'],
  }),
);

userSchema.pre('validate', function () {
  if (!this.email && !this.phone) this.invalidate('email', 'Either email or phone is required');
  if (this.adminPermissions?.length && this.role !== ROLES.ADMIN) {
    this.invalidate('adminPermissions', 'Only admin accounts can hold admin permissions');
  }
});

userSchema.index({ role: 1, status: 1, createdAt: -1 });
userSchema.plugin(preventHardDelete);

export const User = defineModel('User', userSchema);
