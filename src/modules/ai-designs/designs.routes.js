import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { uploadSingle } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import { maxImageBytes } from '../files/files.service.js';
import * as c from './designs.controller.js';
import * as v from './designs.validators.js';

const customer = authorize(ROLES.CUSTOMER);

export function createAiDesignsRouter({ aiLimiter, uploadLimiter }) {
  const router = Router();
  router.use(authenticate, customer);

  router.post(
    '/',
    requireVerifiedContact,
    aiLimiter,
    uploadLimiter,
    uploadSingle({ maxBytes: maxImageBytes() }),
    validate({ body: v.createDesignBody }),
    c.create,
  );
  router.get('/', validate({ query: v.listDesignsQuery }), c.list);
  router.get('/:id', validate({ params: idParamsSchema }), c.get);
  router.post('/:id/select', validate({ params: idParamsSchema, body: v.selectBody }), c.select);
  router.post(
    '/:id/request-quote',
    requireVerifiedContact,
    validate({ params: idParamsSchema, body: v.quoteBody }),
    c.requestQuote,
  );
  return router;
}
