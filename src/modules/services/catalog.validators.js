import { z } from 'zod';
import { PRICING_TYPE, values } from '../../config/enums.js';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single dashes');

const categoryFields = {
  name: safeText({ min: 2, max: 80 }),
  slug,
  description: safeText({ max: 500 }),
  icon: safeText({ max: 100 }),
  parent: objectIdSchema,
  isActive: z.boolean(),
  supportsEmergency: z.boolean(),
  supportsProjects: z.boolean(),
  sortOrder: z.number().int().min(0).max(10_000),
};

export const createCategoryBody = z.strictObject({
  ...categoryFields,
  slug: slug.optional(),
  description: categoryFields.description.optional(),
  icon: categoryFields.icon.optional(),
  parent: objectIdSchema.optional(),
  isActive: z.boolean().optional(),
  supportsEmergency: z.boolean().optional(),
  supportsProjects: z.boolean().optional(),
  sortOrder: categoryFields.sortOrder.optional(),
});

export const updateCategoryBody = z
  .strictObject(categoryFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

const serviceFields = {
  category: objectIdSchema,
  name: safeText({ min: 2, max: 120 }),
  slug,
  description: safeText({ max: 1000 }),
  pricingType: z.enum(values(PRICING_TYPE)),
  basePricePaisa: z.number().int().min(0).max(1_000_000_000),
  unitLabel: safeText({ max: 30 }),
  estimatedDurationMinutes: z.number().int().min(1).max(43_200),
  tags: z.array(safeText({ max: 40 })).max(15),
  isActive: z.boolean(),
};

export const createServiceBody = z.strictObject({
  category: serviceFields.category,
  name: serviceFields.name,
  slug: slug.optional(),
  description: serviceFields.description.optional(),
  pricingType: serviceFields.pricingType.optional(),
  basePricePaisa: serviceFields.basePricePaisa.optional(),
  unitLabel: serviceFields.unitLabel.optional(),
  estimatedDurationMinutes: serviceFields.estimatedDurationMinutes.optional(),
  tags: serviceFields.tags.optional(),
  isActive: serviceFields.isActive.optional(),
});

export const updateServiceBody = z
  .strictObject(serviceFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const listServicesQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  category: objectIdSchema.optional(),
  q: safeText({ max: 100 }).optional(),
});

export const adminListQuery = z.strictObject({
  ...paginationQuerySchema.shape,
  includeInactive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  category: objectIdSchema.optional(),
});
