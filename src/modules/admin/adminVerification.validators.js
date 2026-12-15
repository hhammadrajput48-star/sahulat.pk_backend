import { z } from 'zod';
import { VERIFICATION_LEVEL, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const workerParams = z.strictObject({ userId: objectIdSchema });
export const queueQuery = paginationQuerySchema.extend({
  level: z.enum(values(VERIFICATION_LEVEL)).default(VERIFICATION_LEVEL.DOCUMENTS_SUBMITTED),
});
export const updateBody = z
  .strictObject({
    level: z.enum(values(VERIFICATION_LEVEL)).optional(),
    identityVerified: z.boolean().optional(),
    skillsVerified: z.boolean().optional(),
    reason: safeText({ min: 5, max: 500 }),
  })
  .refine(
    (b) =>
      b.level !== undefined || b.identityVerified !== undefined || b.skillsVerified !== undefined,
    'Nothing to change',
  );
