import mongoose from 'mongoose';
import { COMMISSION_STATUS, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// Per-booking commission record. Example: Rs. 5,000 at 10% => gross 500000, commission 50000,
// worker earning 450000 (all in paisa).
const commissionSchema = new mongoose.Schema(
  {
    booking: ref('Booking', { required: true, unique: true, immutable: true }),
    worker: ref('User', { required: true, immutable: true }),
    category: ref('Category'),
    rule: ref('CommissionRule'),
    grossAmountPaisa: paisa({ required: true, min: 1, immutable: true }),
    rateBps: {
      type: Number,
      required: true,
      min: 0,
      max: 10_000,
      validate: Number.isInteger,
      immutable: true,
    },
    commissionAmountPaisa: paisa({ required: true, immutable: true }),
    workerEarningPaisa: paisa({ required: true, immutable: true }),
    status: { type: String, enum: values(COMMISSION_STATUS), default: COMMISSION_STATUS.ACCRUED },
    earningTransaction: ref('WalletTransaction'),
    settledAt: Date,
    note: { type: String, trim: true, maxlength: 300 },
  },
  schemaOptions(),
);

commissionSchema.pre('validate', function () {
  if (this.commissionAmountPaisa + this.workerEarningPaisa !== this.grossAmountPaisa) {
    this.invalidate(
      'commissionAmountPaisa',
      'commission + worker earning must equal the gross amount',
    );
  }
});

commissionSchema.index({ worker: 1, status: 1, createdAt: -1 });
commissionSchema.index({ status: 1, createdAt: -1 });
commissionSchema.plugin(preventHardDelete);

export const Commission = defineModel('Commission', commissionSchema);
