import { z } from 'zod';
import { paginationQuerySchema } from '../../validators/common.js';

export const listQuery = paginationQuerySchema.extend({
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
