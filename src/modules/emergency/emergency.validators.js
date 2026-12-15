import { z } from 'zod';
import { EMERGENCY_STATUS, values } from '../../config/enums.js';
import {
  coordinatesSchema,
  objectIdSchema,
  paginationQuerySchema,
  safeText,
} from '../../validators/common.js';

export const createEmergencyBody = z.strictObject({
  categoryId: objectIdSchema,
  addressId: objectIdSchema,
  description: safeText({ min: 10, max: 1000 }),
  // The customer's confirmed current position. Overrides the saved address location when given.
  location: coordinatesSchema.optional(),
});

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,100}$/, 'Idempotency-Key must be 8-100 letters, digits, - or _');

const minutes = z.number().int().min(1).max(240);
export const acceptBody = z.strictObject({ etaMinutes: minutes.optional() });
export const etaBody = z.strictObject({ etaMinutes: minutes });
export const reasonBody = z.strictObject({ reason: safeText({ max: 500 }).optional() });

export const listQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  status: z.enum(values(EMERGENCY_STATUS)).optional(),
});
