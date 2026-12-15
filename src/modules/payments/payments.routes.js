import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './payments.controller.js';
import * as rc from './refunds.controller.js';
import * as rv from './refunds.validators.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import * as v from './payments.validators.js';

// The webhook gets the RAW body (see app.js) so the signature can be checked byte for byte.
// It is mounted before authentication on purpose: gateways have no login.
export function createPaymentsRouter({ paymentLimiter }) {
  const router = Router();
  router.post('/webhook', c.webhook);
  router.post('/return', c.paymentReturn); // browser coming back from the hosted page (signature checked)

  router.use(authenticate, authorize(ROLES.CUSTOMER), paymentLimiter);
  router.post(
    '/orders',
    requireVerifiedContact,
    validate({ body: v.createOrderBody }),
    c.createOrder,
  );
  router.get('/orders', validate({ query: v.listOrdersQuery }), c.listOrders);
  router.get('/orders/:id', validate({ params: idParamsSchema }), c.getOrder);
  router.post(
    '/orders/:id/sandbox-complete',
    validate({ params: idParamsSchema, body: v.sandboxCompleteBody }),
    c.sandboxComplete,
  );
  router.post(
    '/refunds',
    requireVerifiedContact,
    validate({ body: rv.requestRefundBody }),
    rc.request,
  );
  router.get('/refunds', validate({ query: rv.listRefundsQuery }), rc.listMine);
  return router;
}

// Admin refund decisions: needs "finance.manage" (or "super").
export const adminRefundsRouter = Router();
adminRefundsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.FINANCE));
adminRefundsRouter.get('/', validate({ query: rv.listRefundsQuery }), rc.adminList);
adminRefundsRouter.get('/:id', validate({ params: idParamsSchema }), rc.adminGet);
adminRefundsRouter.post(
  '/:id/approve',
  validate({ params: idParamsSchema, body: rv.approveRefundBody }),
  rc.adminApprove,
);
adminRefundsRouter.post(
  '/:id/reject',
  validate({ params: idParamsSchema, body: rv.rejectRefundBody }),
  rc.adminReject,
);
