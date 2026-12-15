import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './payouts.controller.js';
import * as v from './payouts.validators.js';

const params = validate({ params: idParamsSchema });

// Worker: own payouts only (the worker id always comes from the login, never from the request).
export function createPayoutsRouter({ paymentLimiter }) {
  const router = Router();
  router.use(authenticate, authorize(ROLES.WORKER), paymentLimiter);
  router.post('/', requireVerifiedContact, validate({ body: v.requestPayoutBody }), c.request);
  router.get('/', validate({ query: v.listPayoutsQuery }), c.listMine);
  router.post('/:id/cancel', params, c.cancel);
  return router;
}

// Admin: needs "finance.manage" (or "super").
export const adminPayoutsRouter = Router();
adminPayoutsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.FINANCE));
adminPayoutsRouter.get('/', validate({ query: v.adminListPayoutsQuery }), c.adminList);
adminPayoutsRouter.get('/:id', params, c.adminGet);
adminPayoutsRouter.get('/:id/destination', params, c.adminDestination);
adminPayoutsRouter.post('/:id/approve', params, c.adminApprove);
adminPayoutsRouter.post(
  '/:id/reject',
  validate({ params: idParamsSchema, body: v.rejectBody }),
  c.adminReject,
);
adminPayoutsRouter.post(
  '/:id/fail',
  validate({ params: idParamsSchema, body: v.rejectBody }),
  c.adminFail,
);
adminPayoutsRouter.post(
  '/:id/mark-paid',
  validate({ params: idParamsSchema, body: v.markPaidBody }),
  c.adminMarkPaid,
);
