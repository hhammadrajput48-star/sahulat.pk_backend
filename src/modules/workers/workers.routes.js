import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import { uploadSingle } from '../../middleware/upload.js';
import { maxDocumentBytes } from '../files/files.service.js';
import * as documents from './documents.controller.js';
import * as dv from './documents.validators.js';
import * as c from './workers.controller.js';
import * as v from './workers.validators.js';

export function createWorkersRouter({ uploadLimiter }) {
  const workersRouter = Router();

  workersRouter.use(authenticate);

  // A worker's own (private) profile: workers only. Declared before "/:id" so "me" is never read as an id.
  const workerOnly = authorize(ROLES.WORKER);
  workersRouter.get('/me', workerOnly, c.getMine);
  workersRouter.patch('/me', workerOnly, validate({ body: v.updateProfileBody }), c.updateMine);
  workersRouter.patch(
    '/me/location',
    workerOnly,
    validate({ body: v.locationBody }),
    c.updateLocation,
  );
  workersRouter.patch(
    '/me/availability',
    workerOnly,
    validate({ body: v.availabilityBody }),
    c.updateAvailability,
  );

  // Identity / skill documents (private): upload, list and withdraw your own.
  workersRouter.post(
    '/me/documents',
    workerOnly,
    uploadLimiter,
    uploadSingle({ maxBytes: maxDocumentBytes() }),
    validate({ body: dv.uploadDocumentBody }),
    documents.upload,
  );
  workersRouter.get('/me/documents', workerOnly, documents.listMine);
  workersRouter.delete(
    '/me/documents/:id',
    workerOnly,
    validate({ params: idParamsSchema }),
    documents.removeMine,
  );

  // Public view of other workers: any logged-in user, limited fields only.
  workersRouter.get('/', validate({ query: v.searchQuery }), c.search);
  workersRouter.get('/:id', validate({ params: idParamsSchema }), c.getPublic);
  return workersRouter;
}
