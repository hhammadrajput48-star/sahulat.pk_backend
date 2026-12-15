import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './tasks.controller.js';
import * as v from './tasks.validators.js';

// Customer and the project's workers. Project membership is re-checked inside every service function.
export const projectTasksRouter = Router();
projectTasksRouter.use(authenticate, authorize(ROLES.CUSTOMER, ROLES.WORKER));
projectTasksRouter.post('/', validate({ body: v.createTaskBody }), c.create);
projectTasksRouter.get('/', validate({ query: v.listTasksQuery }), c.list);
projectTasksRouter.get('/:id', validate({ params: idParamsSchema }), c.get);
projectTasksRouter.patch(
  '/:id',
  validate({ params: idParamsSchema, body: v.updateTaskBody }),
  c.update,
);
