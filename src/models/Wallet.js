import mongoose from 'mongoose';
import { WALLET_STATUS, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// Current balances are a cached summary of the ledger (WalletTransaction). paisa() has min: 0, so a
// negative balance fails validation; services must also update with a conditional $inc guard
// ({ balancePaisa: { $gte: amount } }) inside a MongoDB transaction.
const walletSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true, unique: true, immutable: true }),
    balancePaisa: paisa({ required: true, default: 0 }),
    pendingPaisa: paisa({ required: true, default: 0 }),
    totalEarnedPaisa: paisa({ required: true, default: 0 }),
    totalWithdrawnPaisa: paisa({ required: true, default: 0 }),
    currency: { type: String, enum: ['PKR'], default: 'PKR', immutable: true },
    status: { type: String, enum: values(WALLET_STATUS), default: WALLET_STATUS.ACTIVE },
    frozenReason: { type: String, trim: true, maxlength: 500 },
    frozenBy: ref('User'),
  },
  schemaOptions({ optimisticConcurrency: true }),
);

walletSchema.plugin(preventHardDelete);

export const Wallet = defineModel('Wallet', walletSchema);
