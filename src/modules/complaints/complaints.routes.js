import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { uploadSingle } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import { maxDocumentBytes } from '../files/files.service.js';
import * as c from './complaints.controller.js';
import * as v from './complaints.validators.js';

const customer = authorize(ROLES.CUSTOMER);
const worker = authorize(ROLES.WORKER);
const both = authorize(ROLES.CUSTOMER, ROLES.WORKER);
const params = validate({ params: idParamsSchema });

export function createComplaintsRouter({ uploadLimiter }) {
  const router = Router();
  router.use(authenticate);
  router.post(
    '/',
    customer,
    requireVerifiedContact,
    validate({ body: v.createComplaintBody }),
    c.create,
  );
  router.get('/', both, validate({ query: v.listQuery }), c.list);
  router.get('/:id', both, params, c.get);
  // customer evidence before a decision; worker evidence while the response is open
  router.post(
    '/:id/evidence',
    both,
    params,
    uploadLimiter,
    uploadSingle({ maxBytes: maxDocumentBytes() }),
    c.evidence,
  );
  router.post(
    '/:id/respond',
    worker,
    validate({ params: idParamsSchema, body: v.respondBody }),
    c.respond,
  );
  router.post(
    '/:id/appeal',
    worker,
    validate({ params: idParamsSchema, body: v.appealBody }),
    c.appeal,
  );
  return router;
}

export const adminComplaintsRouter = Router();
adminComplaintsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.COMPLAINTS));
adminComplaintsRouter.get('/', validate({ query: v.adminListQuery }), c.adminList);
adminComplaintsRouter.get('/:id', params, c.adminGet);
adminComplaintsRouter.post('/:id/start', params, c.adminStart);
adminComplaintsRouter.patch(
  '/:id/notes',
  validate({ params: idParamsSchema, body: v.notesBody }),
  c.adminNotes,
);
adminComplaintsRouter.post(
  '/:id/decision',
  validate({ params: idParamsSchema, body: v.decisionBody }),
  c.adminDecide,
);
adminComplaintsRouter.post(
  '/:id/appeal-decision',
  validate({ params: idParamsSchema, body: v.appealDecisionBody }),
  c.adminAppeal,
);
