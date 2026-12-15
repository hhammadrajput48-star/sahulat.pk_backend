import mongoose from 'mongoose';
import { REFUND_REASON, REFUND_STATUS, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const refundSchema = new mongoose.Schema(
  {
    paymentOrder: ref('PaymentOrder', { required: true, immutable: true }),
    booking: ref('Booking'),
    customer: ref('User', { required: true, immutable: true }),
    requestedBy: ref('User', { required: true, immutable: true }),
    amountPaisa: paisa({ required: true, min: 1, immutable: true }),
    reason: { type: String, enum: values(REFUND_REASON), required: true },
    details: { type: String, trim: true, maxlength: 1000 },
    status: { type: String, enum: values(REFUND_STATUS), default: REFUND_STATUS.REQUESTED },
    decidedBy: ref('User'),
    decidedAt: Date,
    decisionNote: { type: String, trim: true, maxlength: 1000 },
    complaint: ref('Complaint'),
    providerRefundId: { type: String, trim: true, maxlength: 120 },
    // Ledger entry that reversed the worker's earning, if any (see WalletTransaction).
    walletReversal: ref('WalletTransaction'),
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 100, immutable: true },
    completedAt: Date,
  },
  schemaOptions(),
);

refundSchema.pre('validate', function () {
  const decided = [REFUND_STATUS.APPROVED, REFUND_STATUS.REJECTED, REFUND_STATUS.COMPLETED];
  if (decided.includes(this.status) && !this.decidedBy) {
    this.invalidate('decidedBy', 'An admin decision is required for this status');
  }
});

refundSchema.index({ requestedBy: 1, idempotencyKey: 1 }, { unique: true });
refundSchema.index({ paymentOrder: 1, status: 1 });
refundSchema.index({ customer: 1, createdAt: -1 });
refundSchema.index({ status: 1, createdAt: 1 });
refundSchema.plugin(preventHardDelete);

export const Refund = defineModel('Refund', refundSchema);
