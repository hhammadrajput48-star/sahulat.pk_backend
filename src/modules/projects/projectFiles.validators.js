import { z } from 'zod';
import { PROJECT_FILE_KIND, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema } from '../../validators/common.js';

// Multipart text fields arrive as strings, so booleans are parsed from "true"/"false".
export const uploadFileBody = z.strictObject({
  kind: z.enum(values(PROJECT_FILE_KIND)),
  taskId: objectIdSchema.optional(),
  milestoneId: objectIdSchema.optional(),
  customerOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export const listFilesQuery = paginationQuerySchema.extend({
  kind: z.enum(values(PROJECT_FILE_KIND)).optional(),
});
export const fileParams = z.strictObject({ id: objectIdSchema, fileId: objectIdSchema });
