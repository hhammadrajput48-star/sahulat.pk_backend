import { z } from 'zod';
import { AVAILABILITY, values } from '../../config/enums.js';
import {
  coordinatesSchema,
  objectIdSchema,
  paginationQuerySchema,
  safeText,
} from '../../validators/common.js';

const skill = z.strictObject({
  name: safeText({ max: 80 }),
  yearsExperience: z.number().int().min(0).max(60).default(0),
});

export const updateProfileBody = z
  .strictObject({
    headline: safeText({ max: 120 }),
    bio: safeText({ max: 1500 }),
    categories: z.array(objectIdSchema).max(10),
    skills: z.array(skill).max(30),
    experienceYears: z.number().int().min(0).max(60),
    serviceAreas: z.array(safeText({ max: 100 })).max(40),
    serviceRadiusKm: z.number().min(1).max(100),
    acceptsEmergency: z.boolean(),
    hourlyRatePaisa: z.number().int().min(0).max(100_000_000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const locationBody = coordinatesSchema;
export const availabilityBody = z.strictObject({ availability: z.enum(values(AVAILABILITY)) });

export const searchQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  category: objectIdSchema.optional(),
  area: safeText({ max: 100 }).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  verifiedOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  availability: z.enum(values(AVAILABILITY)).optional(),
});
