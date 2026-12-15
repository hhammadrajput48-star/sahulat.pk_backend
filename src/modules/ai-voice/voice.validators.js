import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const CONSENT_POLICY_VERSION = '2026-12';

// Consent must be an explicit "true": the assistant never starts without it.
export const startBody = z.strictObject({
  channel: z.enum(['voice', 'text']).default('voice'),
  consent: z.literal(true, { error: 'Your consent is required to use the assistant' }),
});
// What the customer said (from the phone's speech-to-text, or typed).
export const messageBody = z.strictObject({ text: safeText({ max: 500 }) });
export const listQuery = paginationQuerySchema;
export const getQuery = z.strictObject({
  transcript: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
// Only needed for drafts made by phone, which have no address yet.
export const confirmBody = z.strictObject({ addressId: objectIdSchema.optional() });
