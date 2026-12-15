import mongoose from 'mongoose';
import { EMERGENCY_RESPONSE, EMERGENCY_STATUS, ETA_SOURCE, values } from '../config/enums.js';
import {
  addressSnapshotSchema,
  defineModel,
  maxItems,
  paisa,
  ref,
  schemaOptions,
} from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const candidateSchema = new mongoose.Schema(
  {
    worker: ref('User', { required: true }),
    distanceKm: { type: Number, min: 0 },
    notifiedAt: Date,
    response: {
      type: String,
      enum: values(EMERGENCY_RESPONSE),
      default: EMERGENCY_RESPONSE.PENDING,
    },
    respondedAt: Date,
    wave: { type: Number, min: 1, validate: Number.isInteger }, // which dispatch attempt notified this worker
    jobId: { type: String, maxlength: 100 },
  },
  { _id: false },
);

const emergencyRequestSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    category: ref('Category', { required: true }),
    address: { type: addressSnapshotSchema, required: true },
    description: { type: String, required: true, trim: true, maxlength: 1000 },
    status: { type: String, enum: values(EMERGENCY_STATUS), default: EMERGENCY_STATUS.SEARCHING },

    // Set to "customer:category" while the request is active and removed when it ends; a unique index on
    // this key makes duplicate active emergency requests impossible at the database level.
    activeKey: { type: String, maxlength: 80 },
    idempotencyKey: { type: String, minlength: 8, maxlength: 100 },

    dispatch: {
      // Bumped each time the search is restarted (e.g. the assigned worker withdraws), so old jobs become stale.
      round: { type: Number, default: 0, min: 0, validate: Number.isInteger },
      attempts: { type: Number, default: 0, min: 0, validate: Number.isInteger },
      currentRadiusKm: { type: Number, min: 0 },
      maxRadiusKm: { type: Number, min: 0 },
      lastDispatchedAt: Date,
      workerTimeoutSeconds: { type: Number, min: 5, max: 600 },
    },
    candidates: { type: [candidateSchema], validate: maxItems(50) },

    assignedWorker: ref('User'),
    assignedAt: Date,
    booking: ref('Booking'),

    // Emergency charges are stored transparently as separate components.
    charges: {
      visitFeePaisa: paisa({ default: 0 }),
      emergencySurchargePaisa: paisa({ default: 0 }),
      totalPaisa: paisa({ default: 0 }),
    },
    // An ETA is only shown when isReliable is true (real routing data or the worker's own confirmation).
    eta: {
      estimatedArrivalAt: Date,
      source: { type: String, enum: values(ETA_SOURCE) },
      isReliable: { type: Boolean, default: false },
    },
    searchDeadlineAt: Date,
    cancelledAt: Date,
    cancellationReason: { type: String, trim: true, maxlength: 500 },
    completedAt: Date,
  },
  // optimisticConcurrency guards against two writers overwriting each other; assignment itself must still
  // be done with an atomic conditional update (status: searching, assignedWorker: null).
  schemaOptions({ optimisticConcurrency: true }),
);

emergencyRequestSchema.pre('validate', function () {
  if (!this.address?.location)
    this.invalidate('address.location', 'Emergency requests need a precise location');
  const c = this.charges;
  if (c && c.visitFeePaisa + c.emergencySurchargePaisa !== c.totalPaisa) {
    this.invalidate('charges', 'charges.totalPaisa must equal visit fee + emergency surcharge');
  }
  if (this.status === EMERGENCY_STATUS.ASSIGNED && !this.assignedWorker) {
    this.invalidate('assignedWorker', 'An assigned request needs a worker');
  }
  if (this.eta?.estimatedArrivalAt && !this.eta.isReliable) {
    this.invalidate('eta.isReliable', 'An ETA may only be stored when it is reliable');
  }
});

emergencyRequestSchema.index(
  { activeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { activeKey: { $type: 'string' } },
    name: 'one_active_request',
  },
);
emergencyRequestSchema.index(
  { customer: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
emergencyRequestSchema.index({ status: 1, createdAt: -1 });
emergencyRequestSchema.index({ customer: 1, createdAt: -1 });
emergencyRequestSchema.index({ assignedWorker: 1, status: 1 });
emergencyRequestSchema.index({ 'candidates.worker': 1, 'candidates.response': 1 });
emergencyRequestSchema.index({ 'address.location': '2dsphere' });
emergencyRequestSchema.plugin(preventHardDelete);

export const EmergencyRequest = defineModel('EmergencyRequest', emergencyRequestSchema);
