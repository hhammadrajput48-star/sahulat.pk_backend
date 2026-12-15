import mongoose from 'mongoose';
import {
  LEDGER_BUCKET,
  LEDGER_DIRECTION,
  LEDGER_REFERENCE_KIND,
  WALLET_TX_TYPE,
  values,
} from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { immutableRecords } from './plugins/guards.js';

// The financial ledger. Entries are append-only; mistakes are fixed with a REVERSAL entry that points to
// the original through reversalOf. Each entry is idempotent per wallet via idempotencyKey.
const walletTransactionSchema = new mongoose.Schema(
  {
    wallet: ref('Wallet', { required: true }),
    user: ref('User', { required: true }),
    type: { type: String, enum: values(WALLET_TX_TYPE), required: true },
    direction: { type: String, enum: values(LEDGER_DIRECTION), required: true },
    bucket: { type: String, enum: values(LEDGER_BUCKET), default: LEDGER_BUCKET.AVAILABLE },
    amountPaisa: paisa({ required: true, min: 1 }),
    balanceAfterPaisa: paisa({ required: true }),
    reference: {
      kind: { type: String, enum: values(LEDGER_REFERENCE_KIND) },
      id: mongoose.Schema.Types.ObjectId,
    },
    reversalOf: ref('WalletTransaction'),
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 300 },
    createdBy: ref('User'), // null = created by the system
  },
  schemaOptions({ timestamps: { createdAt: true, updatedAt: false } }),
);

walletTransactionSchema.pre('validate', function () {
  if (this.type === WALLET_TX_TYPE.REVERSAL && !this.reversalOf) {
    this.invalidate('reversalOf', 'A reversal must reference the entry it reverses');
  }
  if (this.type !== WALLET_TX_TYPE.REVERSAL && this.reversalOf) {
    this.invalidate('reversalOf', 'Only reversal entries may set reversalOf');
  }
  if (this.type === WALLET_TX_TYPE.ADJUSTMENT && !this.createdBy) {
    this.invalidate('createdBy', 'Manual adjustments must record the admin who made them');
  }
});

walletTransactionSchema.index({ wallet: 1, idempotencyKey: 1 }, { unique: true });
walletTransactionSchema.index({ wallet: 1, createdAt: -1 });
walletTransactionSchema.index({ user: 1, type: 1, createdAt: -1 });
walletTransactionSchema.index({ 'reference.kind': 1, 'reference.id': 1 });
// An entry can be reversed at most once.
walletTransactionSchema.index(
  { reversalOf: 1 },
  {
    unique: true,
    partialFilterExpression: { reversalOf: { $exists: true } },
    name: 'reverse_once',
  },
);
walletTransactionSchema.plugin(immutableRecords);

export const WalletTransaction = defineModel('WalletTransaction', walletTransactionSchema);
