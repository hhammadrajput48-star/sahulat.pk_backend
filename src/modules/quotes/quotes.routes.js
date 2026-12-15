import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './quotes.controller.js';
import * as v from './quotes.validators.js';

export const quotesRouter = Router();
quotesRouter.use(authenticate);

// Worker: own quotes
quotesRouter.get('/', authorize(ROLES.WORKER), validate({ query: v.myQuotesQuery }), c.listMine);
quotesRouter.patch(
  '/:id',
  authorize(ROLES.WORKER),
  validate({ params: idParamsSchema, body: v.updateQuoteBody }),
  c.update,
);
quotesRouter.post(
  '/:id/withdraw',
  authorize(ROLES.WORKER),
  validate({ params: idParamsSchema }),
  c.withdraw,
);

// Customer: decide on quotes for their own bookings
quotesRouter.post(
  '/:id/accept',
  authorize(ROLES.CUSTOMER),
  validate({ params: idParamsSchema }),
  c.accept,
);
quotesRouter.post(
  '/:id/reject',
  authorize(ROLES.CUSTOMER),
  validate({ params: idParamsSchema }),
  c.reject,
);
