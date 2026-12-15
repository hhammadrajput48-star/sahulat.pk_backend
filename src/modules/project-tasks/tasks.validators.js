import { z } from 'zod';
import { TASK_PRIORITY, TASK_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const status = z.enum(values(TASK_STATUS));
const priority = z.enum(values(TASK_PRIORITY));

export const createTaskBody = z.strictObject({
  projectId: objectIdSchema,
  title: safeText({ min: 2, max: 150 }),
  description: safeText({ max: 2000 }).optional(),
  assignedTo: objectIdSchema.optional(),
  priority: priority.optional(),
  deadline: date.optional(),
  weight: z.number().int().min(1).max(100).optional(),
});

export const updateTaskBody = z
  .strictObject({
    title: safeText({ min: 2, max: 150 }),
    description: safeText({ max: 2000 }),
    assignedTo: objectIdSchema.nullable(),
    priority,
    deadline: date.nullable(),
    weight: z.number().int().min(1).max(100),
    status,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const listTasksQuery = paginationQuerySchema.extend({
  projectId: objectIdSchema,
  status: status.optional(),
  assignedTo: objectIdSchema.optional(),
});
