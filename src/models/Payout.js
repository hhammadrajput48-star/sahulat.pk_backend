import mongoose from 'mongoose';
import { PAYOUT_METHOD, PAYOUT_STATUS, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const destinationSchema = new mongoose.Schema(
  {
    method: { type: String, enum: values(PAYOUT_METHOD), required: true },
    accountTitle: { type: String, required: true, trim: true, maxlength: 100 },
    bankName: { type: String, trim: true, maxlength: 100 },
    accountLast4: { type: String, match: /^\d{4}$/ },
    // Encrypted at application level (implemented in the payouts phase); never returned in responses.
    accountNumberEncrypted: { type: String, select: false, maxlength: 500 },
  },
  { _id: false },
);

const payoutSchema = new mongoose.Schema(
  {
    worker: ref('User', { required: true, immutable: true }),
    wallet: ref('Wallet', { required: true, immutable: true }),
    amountPaisa: paisa({ required: true, min: 1, immutable: true }),
    destination: { type: destinationSchema, required: true },
    status: { type: String, enum: values(PAYOUT_STATUS), default: PAYOUT_STATUS.REQUESTED },
    // Funds are moved out of the available balance via a ledger entry when the request is created.
    holdTransaction: ref('WalletTransaction'),
    payoutTransaction: ref('WalletTransaction'),
    reviewedBy: ref('User'),
    reviewedAt: Date,
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    providerReference: { type: String, trim: true, maxlength: 150 },
    paidAt: Date,
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 100, immutable: true },
  },
  schemaOptions({ hide: ['destination.accountNumberEncrypted'] }),
);

payoutSchema.pre('validate', function () {
  if (this.status === PAYOUT_STATUS.REJECTED && !this.rejectionReason) {
    this.invalidate('rejectionReason', 'A rejection reason is required');
  }
  if (this.status === PAYOUT_STATUS.PAID && !this.reviewedBy) {
    this.invalidate('reviewedBy', 'A payout must be approved by an admin before it is paid');
  }
});

payoutSchema.index({ worker: 1, idempotencyKey: 1 }, { unique: true });
payoutSchema.index({ worker: 1, status: 1, createdAt: -1 });
payoutSchema.index({ status: 1, createdAt: 1 });
payoutSchema.plugin(preventHardDelete);

export const Payout = defineModel('Payout', payoutSchema);
