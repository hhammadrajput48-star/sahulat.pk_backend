import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as c from './users.controller.js';
import { updateProfileBody } from './users.validators.js';

export const usersRouter = Router();

// There is no :id route on purpose: a user can only ever reach their own profile.
usersRouter.get('/me', authenticate, c.getMe);
usersRouter.patch('/me', authenticate, validate({ body: updateProfileBody }), c.updateMe);
