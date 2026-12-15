import { z } from 'zod';
import { MILESTONE_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const amount = z.number().int().min(100).max(10_000_000_000);

export const createMilestoneBody = z.strictObject({
  projectId: objectIdSchema,
  title: safeText({ min: 3, max: 150 }),
  description: safeText({ max: 2000 }).optional(),
  amountPaisa: amount,
  payeeId: objectIdSchema,
  dueDate: date.optional(),
});

// Only a milestone that is still "pending" and unpaid can be edited.
export const updateMilestoneBody = z
  .strictObject({
    title: safeText({ min: 3, max: 150 }),
    description: safeText({ max: 2000 }),
    amountPaisa: amount,
    payeeId: objectIdSchema,
    dueDate: date,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const listMilestonesQuery = paginationQuerySchema.extend({
  projectId: objectIdSchema,
  status: z.enum(values(MILESTONE_STATUS)).optional(),
});
export const submitBody = z.strictObject({ note: safeText({ max: 1000 }).optional() });
export const rejectBody = z.strictObject({ reason: safeText({ min: 3, max: 1000 }) });
