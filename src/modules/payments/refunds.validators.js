import { z } from 'zod';
import { REFUND_REASON, REFUND_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const requestRefundBody = z.strictObject({
  orderId: objectIdSchema,
  amountPaisa: z.number().int().min(1).max(1_000_000_000).optional(), // omitted = refund everything left
  reason: z.enum(values(REFUND_REASON)),
  details: safeText({ max: 1000 }).optional(),
});
export const listRefundsQuery = paginationQuerySchema.extend({
  status: z.enum(values(REFUND_STATUS)).optional(),
});
export const approveRefundBody = z.strictObject({
  note: safeText({ max: 1000 }).optional(),
  platformAbsorbs: z.boolean().default(false),
  // Only for gateways without a refund API (JazzCash): the reference of the refund made in its merchant portal.
  providerRefundId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{3,80}$/, 'Use letters, numbers, dots, dashes or underscores')
    .optional(),
});
export const rejectRefundBody = z.strictObject({ note: safeText({ min: 3, max: 1000 }) });
