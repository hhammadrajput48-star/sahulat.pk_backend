import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from '../workers/documents.controller.js';
import * as v from '../workers/documents.validators.js';

// Reviewing identity documents needs the "workers.verify" permission (or "super").
// Viewing the actual file goes through POST /files/sign + GET /files/:token, which also checks this permission
// and writes an audit log entry every time an admin opens somebody else's document.
export const adminWorkerDocumentsRouter = Router();
adminWorkerDocumentsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.WORKERS_VERIFY));

adminWorkerDocumentsRouter.get('/', validate({ query: v.adminDocumentsQuery }), c.adminList);
adminWorkerDocumentsRouter.get('/:id', validate({ params: idParamsSchema }), c.adminGet);
adminWorkerDocumentsRouter.post(
  '/:id/decision',
  validate({ params: idParamsSchema, body: v.decisionBody }),
  c.adminDecide,
);
