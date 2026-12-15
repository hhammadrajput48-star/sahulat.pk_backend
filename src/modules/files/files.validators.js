import { z } from 'zod';
import { objectIdSchema } from '../../validators/common.js';
import { FILE_KINDS } from './files.resolvers.js';

export const signBody = z.strictObject({
  kind: z.enum(FILE_KINDS),
  parentId: objectIdSchema,
  fileId: objectIdSchema,
});

export const tokenParams = z.strictObject({ token: z.string().min(20).max(1500) });
