import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import { uploadSingle } from '../../middleware/upload.js';
import { maxDocumentBytes } from '../files/files.service.js';
import * as c from './projects.controller.js';
import * as fc from './projectFiles.controller.js';
import * as fv from './projectFiles.validators.js';
import * as v from './projects.validators.js';

const params = validate({ params: idParamsSchema });
const withReason = validate({ params: idParamsSchema, body: v.reasonBody });
const customerOnly = authorize(ROLES.CUSTOMER);

// Customers own projects; workers only see projects they were added to. Every handler re-checks
// membership on the server (see projects.access.js).
export function createProjectsRouter({ uploadLimiter }) {
  const projectsRouter = Router();
  projectsRouter.use(authenticate);
  projectsRouter.post(
    '/',
    customerOnly,
    requireVerifiedContact,
    validate({ body: v.createProjectBody }),
    c.create,
  );
  projectsRouter.get(
    '/',
    authorize(ROLES.CUSTOMER, ROLES.WORKER),
    validate({ query: v.listProjectsQuery }),
    c.list,
  );
  projectsRouter.get('/:id', authorize(ROLES.CUSTOMER, ROLES.WORKER), params, c.get);
  projectsRouter.patch(
    '/:id',
    customerOnly,
    validate({ params: idParamsSchema, body: v.updateProjectBody }),
    c.update,
  );
  projectsRouter.post('/:id/publish', customerOnly, params, c.publish);
  projectsRouter.post('/:id/start', customerOnly, params, c.start);
  projectsRouter.post('/:id/hold', customerOnly, withReason, c.hold);
  projectsRouter.post('/:id/resume', customerOnly, params, c.resume);
  projectsRouter.post('/:id/cancel', customerOnly, withReason, c.cancel);
  projectsRouter.post('/:id/complete', customerOnly, params, c.complete);
  projectsRouter.post(
    '/:id/dispute',
    authorize(ROLES.CUSTOMER, ROLES.WORKER),
    withReason,
    c.dispute,
  );
  projectsRouter.post(
    '/:id/participants',
    customerOnly,
    validate({ params: idParamsSchema, body: v.addParticipantBody }),
    c.addParticipant,
  );
  projectsRouter.delete(
    '/:id/participants/:userId',
    customerOnly,
    validate({ params: v.participantParams }),
    c.removeParticipant,
  );

  // Files: auth + role first, then the per-user upload limiter, then the multipart parser (file is read last).
  const anyMember = authorize(ROLES.CUSTOMER, ROLES.WORKER);
  projectsRouter.get(
    '/:id/files',
    anyMember,
    validate({ params: idParamsSchema, query: fv.listFilesQuery }),
    fc.list,
  );
  projectsRouter.post(
    '/:id/files',
    anyMember,
    validate({ params: idParamsSchema }),
    uploadLimiter,
    uploadSingle({ maxBytes: maxDocumentBytes() }),
    validate({ body: fv.uploadFileBody }),
    fc.upload,
  );
  projectsRouter.delete(
    '/:id/files/:fileId',
    anyMember,
    validate({ params: fv.fileParams }),
    fc.remove,
  );
  return projectsRouter;
}

// Admin: monitoring needs "bookings.manage", deciding disputes needs "complaints.manage" (or "super").
export const adminProjectsRouter = Router();
adminProjectsRouter.use(authenticate);
adminProjectsRouter.get(
  '/',
  requirePermission(ADMIN_PERMISSION.BOOKINGS),
  validate({ query: v.listProjectsQuery }),
  c.adminList,
);
adminProjectsRouter.get('/:id', requirePermission(ADMIN_PERMISSION.BOOKINGS), params, c.adminGet);
adminProjectsRouter.post(
  '/:id/disputes/:disputeId/resolve',
  requirePermission(ADMIN_PERMISSION.COMPLAINTS),
  validate({ params: v.disputeParams, body: v.resolveDisputeBody }),
  c.adminResolve,
);
