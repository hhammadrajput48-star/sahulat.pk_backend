import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './milestones.controller.js';
import * as v from './milestones.validators.js';

const params = validate({ params: idParamsSchema });
const customer = authorize(ROLES.CUSTOMER);
const worker = authorize(ROLES.WORKER);

// Membership of the project is re-checked in every service function; the role checks here are a first filter.
export const milestonesRouter = Router();
milestonesRouter.use(authenticate);
milestonesRouter.post('/', customer, validate({ body: v.createMilestoneBody }), c.create);
milestonesRouter.get(
  '/',
  authorize(ROLES.CUSTOMER, ROLES.WORKER),
  validate({ query: v.listMilestonesQuery }),
  c.list,
);
milestonesRouter.get('/:id', authorize(ROLES.CUSTOMER, ROLES.WORKER), params, c.get);
milestonesRouter.patch(
  '/:id',
  customer,
  validate({ params: idParamsSchema, body: v.updateMilestoneBody }),
  c.update,
);
milestonesRouter.post('/:id/approve', customer, params, c.approve);
milestonesRouter.post(
  '/:id/reject',
  customer,
  validate({ params: idParamsSchema, body: v.rejectBody }),
  c.reject,
);
milestonesRouter.post('/:id/start', worker, params, c.start);
milestonesRouter.post(
  '/:id/submit',
  worker,
  validate({ params: idParamsSchema, body: v.submitBody }),
  c.submit,
);
