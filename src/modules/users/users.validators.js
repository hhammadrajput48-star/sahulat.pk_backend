import { z } from 'zod';
import { safeText } from '../../validators/common.js';

// Email, phone, role and status can never be changed through this endpoint (strict + not listed).
export const updateProfileBody = z
  .strictObject({ fullName: safeText({ min: 2, max: 100 }).optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });
