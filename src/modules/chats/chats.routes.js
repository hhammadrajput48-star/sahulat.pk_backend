import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { uploadSingle } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import { maxImageBytes } from '../files/files.service.js';
import * as c from './chats.controller.js';
import * as v from './chats.validators.js';

const members = authorize(ROLES.CUSTOMER, ROLES.WORKER);
const params = validate({ params: idParamsSchema });

export function createChatsRouter({ chatLimiter, uploadLimiter }) {
  const router = Router();
  router.use(authenticate, members);

  router.get('/', validate({ query: v.listChatsQuery }), c.list);
  router.post(
    '/booking/:bookingId',
    chatLimiter,
    validate({ params: v.bookingChatParams }),
    c.openBooking,
  );
  router.post(
    '/project/:projectId',
    chatLimiter,
    validate({ params: v.projectChatParams }),
    c.openProject,
  );
  router.get(
    '/:id/messages',
    validate({ params: idParamsSchema, query: v.messagesQuery }),
    c.messages,
  );
  router.post(
    '/:id/messages',
    chatLimiter,
    validate({ params: idParamsSchema, body: v.sendMessageBody }),
    c.send,
  );
  router.post('/:id/read', chatLimiter, params, c.read);
  router.post(
    '/:id/images',
    chatLimiter,
    params,
    uploadLimiter,
    uploadSingle({ maxBytes: maxImageBytes() }),
    c.sendImage,
  );
  return router;
}

export const adminChatsRouter = Router();
adminChatsRouter.use(authenticate);
adminChatsRouter.get(
  '/:id/messages',
  requirePermission(ADMIN_PERMISSION.COMPLAINTS),
  validate({ params: idParamsSchema, query: v.messagesQuery }),
  c.adminMessages,
);
