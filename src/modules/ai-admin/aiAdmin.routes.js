import { Router } from 'express';
import { z } from 'zod';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/response.js';
import { usageSummary } from './aiAdmin.service.js';

const query = z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30) });

export const adminAiRouter = Router();
adminAiRouter.use(authenticate);
adminAiRouter.get(
  '/usage',
  requirePermission(ADMIN_PERMISSION.AI_MONITOR),
  validate({ query }),
  async (req, res) => sendSuccess(res, { data: await usageSummary(req.valid.query) }),
);
