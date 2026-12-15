import { z } from 'zod';
import { PAYMENT_ORDER_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema } from '../../validators/common.js';

// Pay for a booking OR a project milestone (exactly one). The amount is never accepted from the client.
export const createOrderBody = z
  .strictObject({ bookingId: objectIdSchema.optional(), milestoneId: objectIdSchema.optional() })
  .refine((b) => Boolean(b.bookingId) !== Boolean(b.milestoneId), {
    message: 'Send either bookingId or milestoneId',
    path: ['bookingId'],
  });

export const listOrdersQuery = paginationQuerySchema.extend({
  status: z.enum(values(PAYMENT_ORDER_STATUS)).optional(),
});

export const sandboxCompleteBody = z.strictObject({
  outcome: z.enum(['success', 'failure']).default('success'),
});

// Idempotency-Key header: 8-100 URL-safe characters (a UUID is ideal).
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,100}$/, 'Idempotency-Key must be 8-100 letters, digits, "-" or "_"');
