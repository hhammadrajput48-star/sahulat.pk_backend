import mongoose from 'mongoose';
import { REVIEW_STATUS, values } from '../config/enums.js';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const reviewSchema = new mongoose.Schema(
  {
    booking: ref('Booking', { required: true, unique: true, immutable: true }), // one review per booking
    customer: ref('User', { required: true, immutable: true }),
    worker: ref('User', { required: true, immutable: true }),
    rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
    comment: { type: String, trim: true, maxlength: 1000 },
    status: { type: String, enum: values(REVIEW_STATUS), default: REVIEW_STATUS.PUBLISHED },
    workerReply: {
      message: { type: String, trim: true, maxlength: 1000 },
      at: Date,
    },
    moderation: {
      by: ref('User'),
      at: Date,
      reason: { type: String, trim: true, maxlength: 500 },
    },
  },
  schemaOptions(),
);

reviewSchema.index({ worker: 1, status: 1, createdAt: -1 });
reviewSchema.index({ customer: 1, createdAt: -1 });
reviewSchema.index({ status: 1, createdAt: -1 });
reviewSchema.plugin(preventHardDelete);

export const Review = defineModel('Review', reviewSchema);
