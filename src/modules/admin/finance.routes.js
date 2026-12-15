import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as c from './finance.controller.js';
import * as v from './finance.validators.js';

// Money administration. Wallet adjustments are the most sensitive action, so they need "super".
export const adminFinanceRouter = Router();
adminFinanceRouter.use(authenticate);
const finance = requirePermission(ADMIN_PERMISSION.FINANCE);
adminFinanceRouter.get('/summary', finance, validate({ query: v.summaryQuery }), c.summary);
adminFinanceRouter.get('/payments', finance, validate({ query: v.paymentsQuery }), c.payments);
adminFinanceRouter.get('/wallets/:userId', finance, validate({ params: v.userParams }), c.wallet);
adminFinanceRouter.post(
  '/wallets/:userId/freeze',
  finance,
  validate({ params: v.userParams, body: v.freezeBody }),
  c.freezeWallet,
);
adminFinanceRouter.post(
  '/wallets/:userId/unfreeze',
  finance,
  validate({ params: v.userParams }),
  c.unfreezeWallet,
);
adminFinanceRouter.post(
  '/wallets/:userId/adjust',
  requirePermission(ADMIN_PERMISSION.SUPER),
  validate({ params: v.userParams, body: v.adjustBody }),
  c.adjust,
);
