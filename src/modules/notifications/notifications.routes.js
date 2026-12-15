import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './notifications.controller.js';
import * as v from './notifications.validators.js';

// Every logged-in role (customer, worker, admin) reads only their own notifications.
export const notificationsRouter = Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/', validate({ query: v.listQuery }), c.list);
notificationsRouter.get('/unread-count', c.count);
notificationsRouter.post('/read-all', c.readAll);
notificationsRouter.post('/:id/read', validate({ params: idParamsSchema }), c.read);
