import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import {
  BOOKING_MODE,
  BOOKING_PAYMENT_STATUS,
  BOOKING_STATUS,
  WORK_PHOTO_KIND,
  values,
} from '../config/enums.js';
import {
  addressSnapshotSchema,
  jsonOptions,
  defineModel,
  fileRefSchema,
  maxItems,
  paisa,
  ref,
  schemaOptions,
} from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const statusChangeSchema = new mongoose.Schema(
  {
    status: { type: String, enum: values(BOOKING_STATUS), required: true },
    by: ref('User'),
    note: { type: String, trim: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const workPhotoSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: values(WORK_PHOTO_KIND), required: true },
    file: { type: fileRefSchema, required: true },
    uploadedBy: ref('User', { required: true }),
    at: { type: Date, default: Date.now },
  },
  { toJSON: jsonOptions() },
);

const progressUpdateSchema = new mongoose.Schema(
  {
    note: { type: String, trim: true, maxlength: 1000, required: true },
    percent: { type: Number, min: 0, max: 100, validate: Number.isInteger },
    by: ref('User', { required: true }),
    at: { type: Date, default: Date.now },
  },
  { toJSON: jsonOptions() },
);

const bookingSchema = new mongoose.Schema(
  {
    bookingNumber: {
      type: String,
      unique: true,
      immutable: true,
      default: () => `BK-${randomBytes(5).toString('hex').toUpperCase()}`,
    },
    customer: ref('User', { required: true, immutable: true }),
    worker: ref('User'), // the assigned worker (set when a quote/booking is accepted)
    requestedWorker: ref('User'), // target of a direct booking request
    category: ref('Category', { required: true }),
    service: ref('Service'),
    project: ref('Project'),
    emergencyRequest: ref('EmergencyRequest'),
    mode: { type: String, enum: values(BOOKING_MODE), default: BOOKING_MODE.OPEN },

    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    // Snapshot of the address at booking time so later edits to the saved address don't rewrite history.
    address: { type: addressSnapshotSchema, required: true },
    sourceAddress: ref('Address'),
    scheduledFor: Date,
    isFlexibleSchedule: { type: Boolean, default: false },
    budgetPaisa: paisa(),
    attachments: { type: [fileRefSchema], validate: maxItems(10) },

    status: { type: String, enum: values(BOOKING_STATUS), default: BOOKING_STATUS.OPEN },
    statusHistory: { type: [statusChangeSchema], validate: maxItems(100) },
    acceptedQuote: ref('Quote'),
    expiresAt: Date,

    pricing: {
      totalAmountPaisa: paisa(),
      emergencyChargePaisa: paisa({ default: 0 }), // already included in totalAmountPaisa
      commissionRateBps: { type: Number, min: 0, max: 10_000, validate: Number.isInteger },
      commissionAmountPaisa: paisa(),
      workerEarningPaisa: paisa(),
      currency: { type: String, enum: ['PKR'], default: 'PKR' },
    },
    paymentStatus: {
      type: String,
      enum: values(BOOKING_PAYMENT_STATUS),
      default: BOOKING_PAYMENT_STATUS.UNPAID,
    },

    workPhotos: { type: [workPhotoSchema], validate: maxItems(40) },
    progressUpdates: { type: [progressUpdateSchema], validate: maxItems(60) },
    startedAt: Date,
    completionRequestedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
    cancelledBy: ref('User'),
    cancellationReason: { type: String, trim: true, maxlength: 500 },
  },
  schemaOptions(),
);

bookingSchema.pre('validate', function () {
  const p = this.pricing;
  const isSet = (v) => v !== undefined && v !== null;
  if (isSet(p?.totalAmountPaisa) && isSet(p.commissionAmountPaisa) && isSet(p.workerEarningPaisa)) {
    if (p.commissionAmountPaisa + p.workerEarningPaisa !== p.totalAmountPaisa) {
      this.invalidate('pricing', 'commission + worker earning must equal the total amount');
    }
  }
  if (p?.emergencyChargePaisa > (p?.totalAmountPaisa ?? Infinity)) {
    this.invalidate('pricing.emergencyChargePaisa', 'emergency charge cannot exceed the total');
  }
  if (this.mode === BOOKING_MODE.DIRECT && !this.requestedWorker) {
    this.invalidate('requestedWorker', 'Direct bookings require a requested worker');
  }
});

bookingSchema.index({ customer: 1, status: 1, createdAt: -1 });
bookingSchema.index({ worker: 1, status: 1, createdAt: -1 });
bookingSchema.index(
  { requestedWorker: 1, status: 1, createdAt: -1 },
  { partialFilterExpression: { requestedWorker: { $exists: true } } },
);
bookingSchema.index({ status: 1, category: 1, createdAt: -1 }); // open-job feed for workers
bookingSchema.index({ project: 1 }, { partialFilterExpression: { project: { $exists: true } } });
bookingSchema.index({ 'address.location': '2dsphere' });
bookingSchema.index({ expiresAt: 1 }, { partialFilterExpression: { status: BOOKING_STATUS.OPEN } });
bookingSchema.plugin(preventHardDelete);

export const Booking = defineModel('Booking', bookingSchema);
