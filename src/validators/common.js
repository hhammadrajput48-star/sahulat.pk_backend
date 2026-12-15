import { z } from 'zod';

export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

export const idParamsSchema = z.strictObject({ id: objectIdSchema });

export const paginationQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Max length also protects the server from very expensive hashing of huge inputs.
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

// Accepts 03001234567, 923001234567 or +923001234567 and stores the E.164 form +923001234567.
export function normalizePkPhone(value) {
  const digits = value.replace(/[\s-]/g, '');
  if (/^\+92\d{10}$/.test(digits)) return digits;
  if (/^92\d{10}$/.test(digits)) return `+${digits}`;
  if (/^0\d{10}$/.test(digits)) return `+92${digits.slice(1)}`;
  return value;
}

export const phoneSchema = z
  .string()
  .trim()
  .transform(normalizePkPhone)
  .pipe(z.string().regex(/^\+92\d{10}$/, 'Enter a valid Pakistani mobile number'));

// Plain text only: angle brackets and control characters are rejected, so stored text can never carry markup.
export const safeText = ({ min = 1, max }) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (v) => !/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v),
      'Contains characters that are not allowed',
    );

export const coordinatesSchema = z.strictObject({
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
});
