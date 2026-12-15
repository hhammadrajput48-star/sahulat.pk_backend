import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema, safeText } from '../../validators/common.js';

const code = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');
const identifier = z.string().trim().min(3).max(254);

export const registerBody = z
  .strictObject({
    fullName: safeText({ min: 2, max: 100 }),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    password: passwordSchema,
    role: z.enum(['customer', 'worker']),
  })
  .refine((v) => v.email || v.phone, {
    message: 'Either email or phone is required',
    path: ['email'],
  });

export const loginBody = z.strictObject({ identifier, password: z.string().min(1).max(128) });
export const codeBody = z.strictObject({ code });
export const forgotBody = z.strictObject({ identifier });
export const resetBody = z.strictObject({ identifier, code, newPassword: passwordSchema });
export const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
