import { Router } from 'express';
import { z } from 'zod';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { uploadSingle } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import { maxImageBytes } from '../files/files.service.js';
import * as c from './diagnosis.controller.js';

export function createAiDiagnosisRouter({ aiLimiter, uploadLimiter }) {
  const router = Router();
  router.use(authenticate, authorize(ROLES.CUSTOMER));
  router.post(
    '/',
    requireVerifiedContact,
    aiLimiter,
    uploadLimiter,
    uploadSingle({ maxBytes: maxImageBytes() }),
    validate({ body: z.strictObject({}) }),
    c.diagnose,
  );
  return router;
}
