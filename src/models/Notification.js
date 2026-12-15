import mongoose from 'mongoose';
import { NOTIFICATION_PRIORITY, NOTIFICATION_TYPE, values } from '../config/enums.js';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';

const notificationSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true, immutable: true }),
    type: { type: String, enum: values(NOTIFICATION_TYPE), required: true },
    priority: {
      type: String,
      enum: values(NOTIFICATION_PRIORITY),
      default: NOTIFICATION_PRIORITY.NORMAL,
    },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, trim: true, maxlength: 500 },
    entity: {
      kind: { type: String, maxlength: 40 },
      id: mongoose.Schema.Types.ObjectId,
    },
    deliveredVia: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: false },
      sms: { type: Boolean, default: false },
      push: { type: Boolean, default: false },
    },
    readAt: Date,
    // Retention: notifications are removed automatically after 90 days.
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    },
  },
  schemaOptions(),
);

notificationSchema.index({ user: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Notification = defineModel('Notification', notificationSchema);
