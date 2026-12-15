import mongoose from 'mongoose';
import { PAYMENT_ORDER_STATUS, PAYMENT_PURPOSE, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// One payment attempt/intent for a booking or milestone. Raw card data is never stored: the gateway
// hosts the payment form. Status only changes after a server-verified gateway notification.
const paymentOrderSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    purpose: { type: String, enum: values(PAYMENT_PURPOSE), required: true, immutable: true },
    booking: ref('Booking'),
    milestone: ref('ProjectMilestone'),
    amountPaisa: paisa({ required: true, min: 1, immutable: true }),
    refundedPaisa: paisa({ default: 0 }),
    currency: { type: String, enum: ['PKR'], default: 'PKR', immutable: true },
    status: {
      type: String,
      enum: values(PAYMENT_ORDER_STATUS),
      default: PAYMENT_ORDER_STATUS.CREATED,
    },
    provider: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
    providerOrderId: { type: String, trim: true, maxlength: 120 },
    checkoutUrl: { type: String, trim: true, maxlength: 500 }, // hosted payment page, so a customer can resume
    // Client-supplied (Idempotency-Key header) so a retried request never creates a second order.
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 100, immutable: true },
    expiresAt: Date,
    paidAt: Date,
  },
  schemaOptions(),
);

paymentOrderSchema.pre('validate', function () {
  const hasBooking = Boolean(this.booking);
  const hasMilestone = Boolean(this.milestone);
  if (hasBooking === hasMilestone)
    this.invalidate('booking', 'Exactly one of booking or milestone is required');
  if (this.refundedPaisa > this.amountPaisa)
    this.invalidate('refundedPaisa', 'Refunds cannot exceed the paid amount');
});

paymentOrderSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });
paymentOrderSchema.index(
  { provider: 1, providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } } },
);
paymentOrderSchema.index({ customer: 1, status: 1, createdAt: -1 });
paymentOrderSchema.index(
  { booking: 1, status: 1 },
  { partialFilterExpression: { booking: { $exists: true } } },
);
paymentOrderSchema.index(
  { milestone: 1, status: 1 },
  { partialFilterExpression: { milestone: { $exists: true } } },
);
paymentOrderSchema.index({ status: 1, expiresAt: 1 });
paymentOrderSchema.plugin(preventHardDelete);

export const PaymentOrder = defineModel('PaymentOrder', paymentOrderSchema);
