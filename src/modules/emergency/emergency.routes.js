import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema, paginationQuerySchema } from '../../validators/common.js';
import * as c from './emergency.controller.js';
import * as v from './emergency.validators.js';

const customer = authorize(ROLES.CUSTOMER);
const worker = authorize(ROLES.WORKER);
const params = validate({ params: idParamsSchema });

export function createEmergencyRouter({ emergencyLimiter }) {
  const r = Router();
  r.use(authenticate);

  r.post(
    '/',
    customer,
    requireVerifiedContact,
    emergencyLimiter,
    validate({ body: v.createEmergencyBody }),
    c.create,
  );
  r.get('/', customer, validate({ query: v.listQuery }), c.list);
  r.get('/offers', worker, c.offers); // before "/:id"
  r.get('/:id', authorize(ROLES.CUSTOMER, ROLES.WORKER), params, c.get);

  r.post(
    '/:id/cancel',
    customer,
    validate({ params: idParamsSchema, body: v.reasonBody }),
    c.cancel,
  );
  r.post(
    '/:id/accept',
    worker,
    requireVerifiedContact,
    validate({ params: idParamsSchema, body: v.acceptBody }),
    c.accept,
  );
  r.post('/:id/reject', worker, params, c.reject);
  r.post(
    '/:id/withdraw',
    worker,
    validate({ params: idParamsSchema, body: v.reasonBody }),
    c.withdraw,
  );
  r.patch('/:id/eta', worker, validate({ params: idParamsSchema, body: v.etaBody }), c.updateEta);
  return r;
}

// Admin monitoring of emergency requests ("bookings.manage") ...
export const adminEmergencyRouter = Router();
adminEmergencyRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.BOOKINGS));
adminEmergencyRouter.get(
  '/',
  validate({ query: paginationQuerySchema.extend({ status: v.listQuery.shape.status }).strict() }),
  c.adminList,
);
adminEmergencyRouter.get('/:id', params, c.adminGet);

// ... and of the background job queue (super admin only).
export const adminJobsRouter = Router();
adminJobsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.SUPER));
adminJobsRouter.get('/', c.jobStats);
