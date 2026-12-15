import mongoose from 'mongoose';
import { QUOTE_STATUS, values } from '../config/enums.js';
import { defineModel, maxItems, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const lineItemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 200 },
    amountPaisa: paisa({ required: true }),
  },
  { _id: false },
);

const quoteSchema = new mongoose.Schema(
  {
    booking: ref('Booking', { required: true, immutable: true }),
    worker: ref('User', { required: true, immutable: true }),
    amountPaisa: paisa({ required: true, min: 1 }),
    lineItems: { type: [lineItemSchema], validate: maxItems(20) },
    message: { type: String, trim: true, maxlength: 1000 },
    estimatedDurationMinutes: { type: Number, min: 1, validate: Number.isInteger },
    proposedStartAt: Date,
    validUntil: Date,
    status: { type: String, enum: values(QUOTE_STATUS), default: QUOTE_STATUS.PENDING },
    respondedAt: Date,
  },
  schemaOptions(),
);

quoteSchema.pre('validate', function () {
  if (this.lineItems?.length) {
    const sum = this.lineItems.reduce((total, item) => total + (item.amountPaisa ?? 0), 0);
    if (sum !== this.amountPaisa)
      this.invalidate('lineItems', 'Line items must add up to the quote amount');
  }
});

quoteSchema.index({ booking: 1, worker: 1 }, { unique: true }); // one quote per worker per booking
quoteSchema.index({ worker: 1, status: 1, createdAt: -1 });
quoteSchema.index({ booking: 1, status: 1, amountPaisa: 1 }); // compare quotes
// A booking can have at most one accepted quote.
quoteSchema.index(
  { booking: 1 },
  {
    unique: true,
    partialFilterExpression: { status: QUOTE_STATUS.ACCEPTED },
    name: 'one_accepted_quote_per_booking',
  },
);
quoteSchema.plugin(preventHardDelete);

export const Quote = defineModel('Quote', quoteSchema);
