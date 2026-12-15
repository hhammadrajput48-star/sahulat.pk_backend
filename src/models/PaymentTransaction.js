import mongoose from 'mongoose';
import { PAYMENT_TX_STATUS, PAYMENT_TX_TYPE, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { immutableRecords } from './plugins/guards.js';

// Append-only record of every verified gateway event. The unique (provider, eventId) index makes
// webhook processing idempotent: a replayed notification cannot be applied twice.
const paymentTransactionSchema = new mongoose.Schema(
  {
    paymentOrder: ref('PaymentOrder', { required: true }),
    provider: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
    eventId: { type: String, required: true, trim: true, maxlength: 150 },
    type: { type: String, enum: values(PAYMENT_TX_TYPE), required: true },
    status: { type: String, enum: values(PAYMENT_TX_STATUS), required: true },
    amountPaisa: paisa({ required: true }),
    currency: { type: String, enum: ['PKR'], default: 'PKR' },
    signatureVerified: { type: Boolean, required: true },
    failureCode: { type: String, maxlength: 100 },
    // Hash of the raw gateway payload for forensics; the payload itself is not stored.
    payloadHash: { type: String, maxlength: 128 },
    occurredAt: { type: Date, default: Date.now },
  },
  schemaOptions({ timestamps: { createdAt: true, updatedAt: false } }),
);

paymentTransactionSchema.pre('validate', function () {
  if (this.status === PAYMENT_TX_STATUS.SUCCEEDED && this.signatureVerified !== true) {
    this.invalidate(
      'signatureVerified',
      'A successful payment event must have a verified signature',
    );
  }
});

paymentTransactionSchema.index({ provider: 1, eventId: 1 }, { unique: true });
paymentTransactionSchema.index({ paymentOrder: 1, createdAt: 1 });
paymentTransactionSchema.plugin(immutableRecords);

export const PaymentTransaction = defineModel('PaymentTransaction', paymentTransactionSchema);
