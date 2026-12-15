import { z } from 'zod';
import { ROLE_VALUES, USER_STATUS_VALUES } from '../../config/constants.js';
import { ADMIN_PERMISSION, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const userParams = z.strictObject({ id: objectIdSchema });
export const listUsersQuery = paginationQuerySchema.extend({
  role: z.enum(ROLE_VALUES).optional(),
  status: z.enum(USER_STATUS_VALUES).optional(),
  q: z.string().trim().min(2).max(60).optional(),
});
export const reasonBody = z.strictObject({ reason: safeText({ min: 5, max: 500 }) });
export const permissionsBody = z.strictObject({
  permissions: z.array(z.enum(values(ADMIN_PERMISSION))).max(10),
  reason: safeText({ min: 5, max: 500 }),
});
