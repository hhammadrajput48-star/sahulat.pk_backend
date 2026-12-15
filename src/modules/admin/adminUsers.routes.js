import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from './audit.service.js';
import * as service from './adminUsers.service.js';
import * as v from './adminUsers.validators.js';

export const adminUsersRouter = Router();
adminUsersRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.USERS));

adminUsersRouter.get('/', validate({ query: v.listUsersQuery }), async (req, res) => {
  const { items, meta } = await service.listUsers(req.valid.query);
  return sendSuccess(res, { data: { users: items.map(service.presentUser) }, meta });
});

adminUsersRouter.get('/:id', validate({ params: v.userParams }), async (req, res) =>
  sendSuccess(res, { data: { user: await service.getUser(req.valid.params.id) } }),
);

const action = (name, run, message) => async (req, res) => {
  const result = await run(req);
  const user = result.user ?? result;
  await recordAudit(req, {
    action: name,
    entity: { kind: 'User', id: user._id },
    changes: {
      reason: req.valid.body.reason,
      status: user.status,
      ...(result.before ? { before: result.before, after: user.adminPermissions } : {}),
    },
  });
  return sendSuccess(res, { message, data: { user: service.presentUser(user) } });
};

const withReason = { params: v.userParams, body: v.reasonBody };
adminUsersRouter.post(
  '/:id/suspend',
  validate(withReason),
  action(
    'user.suspend',
    (req) => service.suspend(req.user, req.valid.params.id, req.valid.body.reason),
    'Account suspended',
  ),
);
adminUsersRouter.post(
  '/:id/reinstate',
  validate(withReason),
  action(
    'user.reinstate',
    (req) => service.reinstate(req.user, req.valid.params.id, req.valid.body.reason),
    'Account reinstated',
  ),
);
adminUsersRouter.post(
  '/:id/permissions',
  requirePermission(ADMIN_PERMISSION.SUPER),
  validate({ params: v.userParams, body: v.permissionsBody }),
  action(
    'admin.permissions',
    (req) => service.setPermissions(req.user, req.valid.params.id, req.valid.body.permissions),
    'Permissions updated',
  ),
);
