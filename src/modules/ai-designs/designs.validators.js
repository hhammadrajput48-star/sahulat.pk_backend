import { z } from 'zod';
import { EVENT_TYPE, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';
import { futureDate } from '../bookings/bookings.validators.js';

// Multipart text fields arrive as strings, so numbers and lists are parsed here.
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (v) => !/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v),
      'Contains characters that are not allowed',
    )
    .optional();

export const createDesignBody = z.strictObject({
  eventType: z.enum(values(EVENT_TYPE)),
  budgetPaisa: z
    .string()
    .regex(/^\d{1,10}$/, 'Must be a whole number of paisa')
    .transform(Number)
    .refine((n) => n <= 1_000_000_000, 'Too large')
    .optional(),
  style: optionalText(100),
  // "red, gold, white"
  colors: z
    .string()
    .max(300)
    .transform((v) =>
      v
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
    )
    .pipe(z.array(safeText({ max: 30 })).max(8))
    .optional(),
  notes: optionalText(1000),
});

export const listDesignsQuery = paginationQuerySchema;
export const selectBody = z.strictObject({ suggestionId: objectIdSchema });
export const quoteBody = z.strictObject({
  categoryId: objectIdSchema,
  addressId: objectIdSchema,
  scheduledFor: futureDate({ minMinutes: 15, maxDays: 180 }).optional(),
});
