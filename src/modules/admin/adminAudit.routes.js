import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { ADMIN_PERMISSION, AUDIT_OUTCOME, values } from '../../config/enums.js';
import { AuditLog } from '../../models/index.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';
import { idParamsSchema, objectIdSchema, paginationQuerySchema } from '../../validators/common.js';

const listQuery = paginationQuerySchema.extend({
  actor: objectIdSchema.optional(),
  action: z.string().trim().min(2).max(100).optional(),
  entityKind: z.string().trim().min(1).max(40).optional(),
  entityId: objectIdSchema.optional(),
  outcome: z.enum(values(AUDIT_OUTCOME)).optional(),
  from: z.iso
    .datetime({ offset: true })
    .transform((v) => new Date(v))
    .optional(),
  to: z.iso
    .datetime({ offset: true })
    .transform((v) => new Date(v))
    .optional(),
});

const present = (a, withDetails = false) => ({
  id: String(a._id),
  actor: a.actor ? String(a.actor) : undefined,
  actorRole: a.actorRole,
  action: a.action,
  entity: a.entity?.kind
    ? { kind: a.entity.kind, id: a.entity.id ? String(a.entity.id) : undefined }
    : undefined,
  outcome: a.outcome,
  ip: a.ip,
  createdAt: a.createdAt,
  ...(withDetails ? { changes: a.changes, userAgent: a.userAgent, requestId: a.requestId } : {}),
});

// Read-only: the audit log can never be edited or deleted through the API (the model forbids it too).
export const adminAuditRouter = Router();
adminAuditRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.AUDIT_READ));

adminAuditRouter.get('/', validate({ query: listQuery }), async (req, res) => {
  const { page, limit, actor, action, entityKind, entityId, outcome, from, to } = req.valid.query;
  const filter = {
    ...(actor ? { actor } : {}),
    ...(action ? { action } : {}),
    ...(entityKind ? { 'entity.kind': entityKind } : {}),
    ...(entityId ? { 'entity.id': entityId } : {}),
    ...(outcome ? { outcome } : {}),
    ...(from || to
      ? {
          createdAt: mongoose.trusted({
            ...(from ? { $gte: from } : {}),
            ...(to ? { $lte: to } : {}),
          }),
        }
      : {}),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter),
  ]);
  return sendSuccess(res, {
    data: { logs: items.map((a) => present(a)) },
    meta: pageMeta({ page, limit, total }),
  });
});

adminAuditRouter.get('/:id', validate({ params: idParamsSchema }), async (req, res) => {
  const entry = await AuditLog.findById(req.valid.params.id).select('+changes');
  if (!entry) throw AppError.notFound('Audit entry not found');
  return sendSuccess(res, { data: { log: present(entry, true) } });
});
