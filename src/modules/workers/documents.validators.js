import { z } from 'zod';
import { DOCUMENT_STATUS, DOCUMENT_TYPE, values } from '../../config/enums.js';
import { paginationQuerySchema, safeText } from '../../validators/common.js';

export const uploadDocumentBody = z.strictObject({ type: z.enum(values(DOCUMENT_TYPE)) });

export const adminDocumentsQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  status: z.enum(values(DOCUMENT_STATUS)).optional(),
  type: z.enum(values(DOCUMENT_TYPE)).optional(),
});

export const decisionBody = z
  .strictObject({
    decision: z.enum(['approve', 'reject']),
    reason: safeText({ min: 5, max: 500 }).optional(),
  })
  .refine((v) => v.decision === 'approve' || Boolean(v.reason), {
    message: 'A reason is required when rejecting a document',
    path: ['reason'],
  });
