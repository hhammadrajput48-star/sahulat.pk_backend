import { z } from 'zod';
import { BOOKING_STATUS, WORK_PHOTO_KIND, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const futureDate = ({ minMinutes = 0, maxDays = 365 } = {}) =>
  z.iso
    .datetime({ offset: true })
    .transform((v) => new Date(v))
    .refine((d) => d.getTime() >= Date.now() + minMinutes * 60_000, {
      message: minMinutes
        ? `Must be at least ${minMinutes} minutes from now`
        : 'Must be in the future',
    })
    .refine((d) => d.getTime() <= Date.now() + maxDays * 86_400_000, {
      message: `Must be within the next ${maxDays} days`,
    });

export const createBookingBody = z.strictObject({
  categoryId: objectIdSchema,
  serviceId: objectIdSchema.optional(),
  addressId: objectIdSchema,
  title: safeText({ min: 3, max: 150 }),
  description: safeText({ min: 10, max: 2000 }),
  scheduledFor: futureDate({ minMinutes: 15, maxDays: 180 }).optional(),
  isFlexibleSchedule: z.boolean().optional(),
  budgetPaisa: z.number().int().min(0).max(1_000_000_000).optional(),
  // Present = a direct request to one specific worker (that worker's User id).
  requestedWorkerId: objectIdSchema.optional(),
});

export const listBookingsQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  status: z.enum(values(BOOKING_STATUS)).optional(),
});

export const availableQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  category: objectIdSchema.optional(),
});

export const reasonBody = z.strictObject({ reason: safeText({ max: 500 }).optional() });
export const disputeBody = z.strictObject({ reason: safeText({ min: 10, max: 2000 }) });
export const progressBody = z.strictObject({
  note: safeText({ min: 1, max: 1000 }),
  percent: z.number().int().min(0).max(100).optional(),
});

export const adminBookingsQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  status: z.enum(values(BOOKING_STATUS)).optional(),
  category: objectIdSchema.optional(),
});

// Multipart text field sent together with the file.
export const workPhotoBody = z.strictObject({ kind: z.enum(values(WORK_PHOTO_KIND)) });
