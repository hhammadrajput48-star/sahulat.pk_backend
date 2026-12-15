import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from './audit.service.js';
import * as service from './adminVerification.service.js';
import * as v from './adminVerification.validators.js';

export const adminVerificationRouter = Router();
adminVerificationRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.WORKERS_VERIFY));

// Workers waiting for a decision (default: documents submitted).
adminVerificationRouter.get('/', validate({ query: v.queueQuery }), async (req, res) => {
  const { items, meta } = await service.queue(req.valid.query);
  return sendSuccess(res, { data: { workers: items }, meta });
});

adminVerificationRouter.get('/:userId', validate({ params: v.workerParams }), async (req, res) =>
  sendSuccess(res, {
    data: { verification: await service.getVerification(req.valid.params.userId) },
  }),
);

adminVerificationRouter.patch(
  '/:userId',
  validate({ params: v.workerParams, body: v.updateBody }),
  async (req, res) => {
    const {
      v: record,
      from,
      evidence,
    } = await service.update(req.user.id, req.valid.params.userId, req.valid.body);
    await recordAudit(req, {
      action: 'worker.verification',
      entity: { kind: 'Worker', id: req.valid.params.userId },
      changes: {
        from,
        to: record.level,
        identityVerified: record.identityVerified,
        skillsVerified: record.skillsVerified,
        reason: req.valid.body.reason,
      },
    });
    return sendSuccess(res, {
      message: 'Verification updated',
      data: {
        verification: {
          level: record.level,
          identityVerified: record.identityVerified,
          skillsVerified: record.skillsVerified,
          evidence,
        },
      },
    });
  },
);
