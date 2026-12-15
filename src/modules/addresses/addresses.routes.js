import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema, paginationQuerySchema } from '../../validators/common.js';
import * as c from './addresses.controller.js';
import { createAddressBody, updateAddressBody } from './addresses.validators.js';

export const addressesRouter = Router();

addressesRouter.use(authenticate, authorize(ROLES.CUSTOMER));

addressesRouter.post('/', validate({ body: createAddressBody }), c.create);
addressesRouter.get('/', validate({ query: paginationQuerySchema }), c.list);
addressesRouter.get('/:id', validate({ params: idParamsSchema }), c.get);
addressesRouter.patch(
  '/:id',
  validate({ params: idParamsSchema, body: updateAddressBody }),
  c.update,
);
addressesRouter.post('/:id/default', validate({ params: idParamsSchema }), c.setDefault);
addressesRouter.delete('/:id', validate({ params: idParamsSchema }), c.remove);
