import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import {
  APPEAL_STATUS,
  COMPLAINT_ACTION,
  COMPLAINT_CATEGORY,
  COMPLAINT_OUTCOME,
  COMPLAINT_STATUS,
  values,
} from '../config/enums.js';
import { defineModel, fileRefSchema, maxItems, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const complaintSchema = new mongoose.Schema(
  {
    complaintNumber: {
      type: String,
      unique: true,
      immutable: true,
      default: () => `CP-${randomBytes(5).toString('hex').toUpperCase()}`,
    },
    customer: ref('User', { required: true, immutable: true }),
    worker: ref('User', { required: true, immutable: true }),
    booking: ref('Booking', { required: true, immutable: true }),
    category: { type: String, enum: values(COMPLAINT_CATEGORY), required: true },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 3000 },
    evidence: { type: [fileRefSchema], validate: maxItems(10) },
    status: {
      type: String,
      enum: values(COMPLAINT_STATUS),
      default: COMPLAINT_STATUS.AWAITING_WORKER_RESPONSE,
    },

    workerResponse: {
      message: { type: String, trim: true, maxlength: 3000 },
      evidence: { type: [fileRefSchema], validate: maxItems(10) },
      respondedAt: Date,
    },
    responseDueAt: Date,

    investigation: {
      assignedAdmin: ref('User'),
      startedAt: Date,
      notes: { type: String, trim: true, maxlength: 4000, select: false },
    },

    // Actions are recorded only after an admin decision and must cite the published platform policy.
    // Nothing here moves money automatically.
    decision: {
      outcome: { type: String, enum: values(COMPLAINT_OUTCOME) },
      reason: { type: String, trim: true, maxlength: 3000 },
      actionTaken: { type: String, enum: values(COMPLAINT_ACTION) },
      policyReference: { type: String, trim: true, maxlength: 200 },
      refund: ref('Refund'),
      decidedBy: ref('User'),
      decidedAt: Date,
    },

    appeal: {
      message: { type: String, trim: true, maxlength: 3000 },
      filedAt: Date,
      status: { type: String, enum: values(APPEAL_STATUS) },
      decidedBy: ref('User'),
      decidedAt: Date,
      reason: { type: String, trim: true, maxlength: 3000 },
    },
  },
  schemaOptions({ hide: ['investigation.notes'] }),
);

complaintSchema.pre('validate', function () {
  const d = this.decision;
  if (d?.outcome && !(d.reason && d.decidedBy && d.decidedAt)) {
    this.invalidate('decision', 'A decision needs a reason, the deciding admin and a date');
  }
  if (d?.actionTaken && d.actionTaken !== COMPLAINT_ACTION.NONE && !d.policyReference) {
    this.invalidate(
      'decision.policyReference',
      'An action must cite the platform policy it is based on',
    );
  }
  if (d?.actionTaken && !d.outcome)
    this.invalidate('decision.outcome', 'An action requires a recorded outcome');
  if (this.appeal?.status && !this.appeal.message)
    this.invalidate('appeal.message', 'An appeal needs a message');
});

complaintSchema.index({ customer: 1, booking: 1 }, { unique: true }); // one complaint per booking per customer
complaintSchema.index({ worker: 1, status: 1, createdAt: -1 });
complaintSchema.index({ customer: 1, createdAt: -1 });
complaintSchema.index({ status: 1, createdAt: 1 });
complaintSchema.index(
  { 'investigation.assignedAdmin': 1, status: 1 },
  { partialFilterExpression: { 'investigation.assignedAdmin': { $exists: true } } },
);
complaintSchema.index({ status: 1, responseDueAt: 1 });
complaintSchema.plugin(preventHardDelete);

export const Complaint = defineModel('Complaint', complaintSchema);
