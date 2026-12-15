import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './commissions.controller.js';
import * as v from './commissions.validators.js';

// Worker: their own commission records.
export const commissionsRouter = Router();
commissionsRouter.use(authenticate, authorize(ROLES.WORKER));
commissionsRouter.get('/', validate({ query: v.listCommissionsQuery }), c.listMine);

// Admin: "finance.manage" (or "super").
export const adminCommissionsRouter = Router();
adminCommissionsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.FINANCE));
adminCommissionsRouter.get(
  '/commissions',
  validate({ query: v.adminListCommissionsQuery }),
  c.adminList,
);
adminCommissionsRouter.get('/commission-rules', validate({ query: v.listRulesQuery }), c.listRules);
adminCommissionsRouter.post(
  '/commission-rules',
  validate({ body: v.createRuleBody }),
  c.createRule,
);
adminCommissionsRouter.post(
  '/commission-rules/:id/deactivate',
  validate({ params: idParamsSchema }),
  c.deactivateRule,
);
