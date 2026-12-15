import { z } from 'zod';
import { COMMISSION_STATUS, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const listCommissionsQuery = paginationQuerySchema.extend({
  status: z.enum(values(COMMISSION_STATUS)).optional(),
});
export const adminListCommissionsQuery = listCommissionsQuery.extend({
  worker: objectIdSchema.optional(),
});

// rateBps: 1000 = 10%. The model caps it at 50%.
export const createRuleBody = z.strictObject({
  category: objectIdSchema.nullable().optional(), // omitted/null = default rule for all categories
  rateBps: z.number().int().min(0).max(5000),
  effectiveFrom: z.coerce.date().optional(),
  note: safeText({ max: 300 }).optional(),
});
export const listRulesQuery = paginationQuerySchema.extend({
  category: objectIdSchema.optional(),
  active: z.enum(['true', 'false']).optional(),
});
