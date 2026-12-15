import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './reviews.controller.js';
import * as v from './reviews.validators.js';

export const reviewsRouter = Router();
reviewsRouter.use(authenticate);
const customer = authorize(ROLES.CUSTOMER);
const worker = authorize(ROLES.WORKER);

reviewsRouter.post('/', customer, validate({ body: v.createReviewBody }), c.create);
reviewsRouter.get('/mine', customer, validate({ query: v.listQuery }), c.mine);
reviewsRouter.get('/received', worker, validate({ query: v.listQuery }), c.received);
// reviews about one worker: any logged-in customer or worker (admins use /admin/reviews)
reviewsRouter.get(
  '/worker/:workerId',
  authorize(ROLES.CUSTOMER, ROLES.WORKER),
  validate({ params: v.workerParams, query: v.listQuery }),
  c.forWorker,
);
reviewsRouter.post(
  '/:id/reply',
  worker,
  validate({ params: idParamsSchema, body: v.replyBody }),
  c.reply,
);
reviewsRouter.post(
  '/:id/flag',
  worker,
  validate({ params: idParamsSchema, body: v.flagBody }),
  c.flag,
);

export const adminReviewsRouter = Router();
adminReviewsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.COMPLAINTS));
adminReviewsRouter.get('/', validate({ query: v.adminListQuery }), c.adminList);
adminReviewsRouter.post(
  '/:id/moderate',
  validate({ params: idParamsSchema, body: v.moderateBody }),
  c.adminModerate,
);
