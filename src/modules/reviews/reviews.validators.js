import { z } from 'zod';
import { REVIEW_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const createReviewBody = z.strictObject({
  bookingId: objectIdSchema,
  rating: z.number().int().min(1).max(5),
  comment: safeText({ max: 1000 }).optional(),
});
export const replyBody = z.strictObject({ message: safeText({ max: 1000 }) });
export const flagBody = z.strictObject({ reason: safeText({ min: 5, max: 500 }) });
export const workerParams = z.strictObject({ workerId: objectIdSchema });
export const listQuery = paginationQuerySchema;

export const adminListQuery = paginationQuerySchema.extend({
  status: z.enum(values(REVIEW_STATUS)).optional(),
  workerId: objectIdSchema.optional(),
});
export const moderateBody = z.strictObject({
  action: z.enum(['hide', 'remove', 'restore']),
  reason: safeText({ min: 5, max: 500 }),
});
