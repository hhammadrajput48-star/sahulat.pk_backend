import { z } from 'zod';
import { PAYMENT_ORDER_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const summaryQuery = z
  .strictObject({ from: z.coerce.date().optional(), to: z.coerce.date().optional() })
  .refine((q) => !q.from || !q.to || q.from < q.to, {
    message: 'from must be before to',
    path: ['to'],
  });
export const paymentsQuery = paginationQuerySchema.extend({
  status: z.enum(values(PAYMENT_ORDER_STATUS)).optional(),
});
export const userParams = z.strictObject({ userId: objectIdSchema });
export const freezeBody = z.strictObject({ reason: safeText({ min: 3, max: 500 }) });
export const adjustBody = z.strictObject({
  direction: z.enum(['credit', 'debit']),
  amountPaisa: z.number().int().min(1).max(1_000_000_000),
  reason: safeText({ min: 5, max: 300 }),
});
