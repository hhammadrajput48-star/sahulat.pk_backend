import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './voice.controller.js';
import * as v from './voice.validators.js';

export function createAiVoiceRouter({ aiLimiter }) {
  const router = Router();
  router.use(authenticate, authorize(ROLES.CUSTOMER));
  const params = validate({ params: idParamsSchema });

  router.post(
    '/conversations',
    requireVerifiedContact,
    aiLimiter,
    validate({ body: v.startBody }),
    c.start,
  );
  router.get('/conversations', validate({ query: v.listQuery }), c.list);
  router.get('/conversations/:id', validate({ params: idParamsSchema, query: v.getQuery }), c.get);
  router.post(
    '/conversations/:id/messages',
    aiLimiter,
    validate({ params: idParamsSchema, body: v.messageBody }),
    c.message,
  );
  router.post(
    '/conversations/:id/confirm',
    requireVerifiedContact,
    validate({ params: idParamsSchema, body: v.confirmBody }),
    c.confirm,
  );
  router.post('/conversations/:id/cancel', params, c.cancel);
  router.delete('/conversations/:id/transcript', params, c.removeTranscript);
  return router;
}
