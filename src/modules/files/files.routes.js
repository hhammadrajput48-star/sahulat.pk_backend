import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as c from './files.controller.js';
import * as v from './files.validators.js';

export const filesRouter = Router();
filesRouter.use(authenticate);

filesRouter.post('/sign', validate({ body: v.signBody }), c.sign);
filesRouter.get('/:token', validate({ params: v.tokenParams }), c.download);
