import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as c from './wallet.controller.js';
import * as v from './wallet.validators.js';

// Workers see only their own wallet: the wallet is always looked up by the logged-in user's id.
export const walletRouter = Router();
walletRouter.use(authenticate, authorize(ROLES.WORKER));
walletRouter.get('/', c.getWallet);
walletRouter.get('/transactions', validate({ query: v.listTransactionsQuery }), c.listTransactions);
