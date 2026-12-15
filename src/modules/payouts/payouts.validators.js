import { z } from 'zod';
import { PAYOUT_METHOD, PAYOUT_STATUS, values } from '../../config/enums.js';
import {
  safeText,
  paginationQuerySchema,
  phoneSchema,
  objectIdSchema,
} from '../../validators/common.js';

const amount = z.number().int().min(1).max(1_000_000_000);

// Bank: IBAN/account number (letters+digits, ends in 4 digits). JazzCash/Easypaisa: a Pakistani mobile number.
const destination = z
  .strictObject({
    method: z.enum(values(PAYOUT_METHOD)),
    accountTitle: safeText({ min: 2, max: 100 }),
    bankName: safeText({ max: 100 }).optional(),
    accountNumber: z.string().trim().toUpperCase().min(8).max(34),
  })
  .superRefine((d, ctx) => {
    if (d.method === PAYOUT_METHOD.BANK_TRANSFER) {
      if (!/^[A-Z0-9]{8,34}$/.test(d.accountNumber) || !/\d{4}$/.test(d.accountNumber)) {
        ctx.addIssue({
          code: 'custom',
          path: ['accountNumber'],
          message: 'Enter a valid account number or IBAN',
        });
      }
      if (!d.bankName)
        ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Bank name is required' });
    } else if (!phoneSchema.safeParse(d.accountNumber).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountNumber'],
        message: 'Enter a valid Pakistani mobile number',
      });
    }
  })
  .transform((d) =>
    d.method === PAYOUT_METHOD.BANK_TRANSFER
      ? d
      : { ...d, accountNumber: phoneSchema.parse(d.accountNumber) },
  );

export const requestPayoutBody = z.strictObject({ amountPaisa: amount, destination });

export const listPayoutsQuery = paginationQuerySchema.extend({
  status: z.enum(values(PAYOUT_STATUS)).optional(),
});
export const adminListPayoutsQuery = listPayoutsQuery.extend({ worker: objectIdSchema.optional() });

export const rejectBody = z.strictObject({ reason: safeText({ min: 3, max: 500 }) });
export const markPaidBody = z.strictObject({ providerReference: safeText({ min: 3, max: 150 }) });
