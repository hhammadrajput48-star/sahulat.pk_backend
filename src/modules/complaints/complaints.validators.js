import { z } from 'zod';
import {
  COMPLAINT_ACTION,
  COMPLAINT_CATEGORY,
  COMPLAINT_OUTCOME,
  COMPLAINT_STATUS,
  values,
} from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const createComplaintBody = z.strictObject({
  bookingId: objectIdSchema,
  category: z.enum(values(COMPLAINT_CATEGORY)),
  description: safeText({ min: 10, max: 3000 }),
});
export const respondBody = z.strictObject({ message: safeText({ min: 5, max: 3000 }) });
export const appealBody = z.strictObject({ message: safeText({ min: 10, max: 3000 }) });
export const listQuery = paginationQuerySchema.extend({
  status: z.enum(values(COMPLAINT_STATUS)).optional(),
});
export const evidenceParams = z.strictObject({ id: objectIdSchema });

// ---- admin ----
export const adminListQuery = listQuery.extend({
  category: z.enum(values(COMPLAINT_CATEGORY)).optional(),
  workerId: objectIdSchema.optional(),
  assignedToMe: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export const notesBody = z.strictObject({ notes: safeText({ max: 4000 }) });
export const decisionBody = z
  .strictObject({
    outcome: z.enum(values(COMPLAINT_OUTCOME)),
    reason: safeText({ min: 10, max: 3000 }),
    actionTaken: z.enum(values(COMPLAINT_ACTION)).default(COMPLAINT_ACTION.NONE),
    // Every action must point at the published platform policy it is based on.
    policyReference: safeText({ min: 3, max: 200 }).optional(),
    refundId: objectIdSchema.optional(),
  })
  .refine((b) => b.actionTaken === COMPLAINT_ACTION.NONE || Boolean(b.policyReference), {
    path: ['policyReference'],
    message: 'An action must cite the platform policy it is based on',
  })
  .refine((b) => b.actionTaken === COMPLAINT_ACTION.REFUND || !b.refundId, {
    path: ['refundId'],
    message: 'A refund can only be linked when the action is "refund"',
  });
export const appealDecisionBody = z.strictObject({
  status: z.enum(['upheld', 'rejected']),
  reason: safeText({ min: 10, max: 3000 }),
});
