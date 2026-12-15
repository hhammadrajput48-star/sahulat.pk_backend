import { z } from 'zod';
import { PROJECT_STATUS, PROJECT_TYPE, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const budget = z.number().int().min(0).max(10_000_000_000);

export const createProjectBody = z.strictObject({
  title: safeText({ min: 3, max: 150 }),
  description: safeText({ min: 10, max: 4000 }),
  type: z.enum(values(PROJECT_TYPE)),
  addressId: objectIdSchema, // the project site; the customer's own address is copied as a snapshot
  budgetPaisa: budget.optional(),
  startDate: date.optional(),
  targetEndDate: date.optional(),
});

export const updateProjectBody = z
  .strictObject({
    title: safeText({ min: 3, max: 150 }),
    description: safeText({ min: 10, max: 4000 }),
    budgetPaisa: budget,
    startDate: date,
    targetEndDate: date,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const listProjectsQuery = paginationQuerySchema.extend({
  status: z.enum(values(PROJECT_STATUS)).optional(),
});

export const addParticipantBody = z.strictObject({
  workerId: objectIdSchema,
  categoryId: objectIdSchema.optional(),
});
export const participantParams = z.strictObject({ id: objectIdSchema, userId: objectIdSchema });
export const reasonBody = z.strictObject({ reason: safeText({ min: 3, max: 1000 }) });

export const disputeParams = z.strictObject({ id: objectIdSchema, disputeId: objectIdSchema });
export const resolveDisputeBody = z.strictObject({
  resolution: safeText({ min: 3, max: 2000 }),
  action: z.enum(['resume', 'cancel']),
});
