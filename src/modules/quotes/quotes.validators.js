import { z } from 'zod';
import { QUOTE_STATUS, values } from '../../config/enums.js';
import { paginationQuerySchema, safeText } from '../../validators/common.js';
import { futureDate } from '../bookings/bookings.validators.js';

const amount = z.number().int().min(1).max(1_000_000_000);
const lineItem = z.strictObject({
  description: safeText({ max: 200 }),
  amountPaisa: z.number().int().min(0).max(1_000_000_000),
});

const fields = {
  amountPaisa: amount,
  lineItems: z.array(lineItem).max(20),
  message: safeText({ max: 1000 }),
  estimatedDurationMinutes: z.number().int().min(1).max(43_200),
  proposedStartAt: futureDate({ maxDays: 180 }),
  validUntil: futureDate({ minMinutes: 5, maxDays: 14 }),
};

export const createQuoteBody = z.strictObject({
  amountPaisa: fields.amountPaisa,
  lineItems: fields.lineItems.optional(),
  message: fields.message.optional(),
  estimatedDurationMinutes: fields.estimatedDurationMinutes.optional(),
  proposedStartAt: fields.proposedStartAt.optional(),
  validUntil: fields.validUntil.optional(),
});

export const updateQuoteBody = z
  .strictObject(fields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const myQuotesQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  status: z.enum(values(QUOTE_STATUS)).optional(),
});

export const compareQuotesQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  sort: z.enum(['amount_asc', 'amount_desc', 'rating', 'newest']).default('amount_asc'),
});
