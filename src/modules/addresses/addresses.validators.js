import { z } from 'zod';
import { ADDRESS_LABEL, values } from '../../config/enums.js';
import { coordinatesSchema, safeText } from '../../validators/common.js';

const fields = {
  label: z.enum(values(ADDRESS_LABEL)),
  recipientName: safeText({ max: 100 }),
  line1: safeText({ max: 200 }),
  line2: safeText({ max: 200 }),
  area: safeText({ max: 100 }),
  city: safeText({ max: 100 }),
  postalCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{3,12}$/, 'Invalid postal code'),
  location: coordinatesSchema,
  isDefault: z.literal(true),
};

export const createAddressBody = z.strictObject({
  label: fields.label.optional(),
  recipientName: fields.recipientName.optional(),
  line1: fields.line1,
  line2: fields.line2.optional(),
  area: fields.area,
  city: fields.city.optional(),
  postalCode: fields.postalCode.optional(),
  location: fields.location.optional(),
  isDefault: fields.isDefault.optional(),
});

export const updateAddressBody = z
  .strictObject({
    label: fields.label,
    recipientName: fields.recipientName,
    line1: fields.line1,
    line2: fields.line2,
    area: fields.area,
    city: fields.city,
    postalCode: fields.postalCode,
    location: fields.location,
    isDefault: fields.isDefault,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });
