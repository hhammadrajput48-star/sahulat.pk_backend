import mongoose from 'mongoose';
import { AUDIT_OUTCOME, values } from '../config/enums.js';
import { ROLE_VALUES } from '../config/constants.js';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { immutableRecords } from './plugins/guards.js';

// Append-only record of sensitive actions (admin decisions, money movements, permission changes, failed
// access attempts). Never stores passwords, tokens or document contents.
const auditLogSchema = new mongoose.Schema(
  {
    actor: ref('User'), // empty for system actions or unauthenticated attempts
    actorRole: { type: String, enum: ROLE_VALUES },
    action: { type: String, required: true, trim: true, maxlength: 100 }, // e.g. "worker.verify"
    entity: {
      kind: { type: String, maxlength: 40 },
      id: mongoose.Schema.Types.ObjectId,
    },
    outcome: { type: String, enum: values(AUDIT_OUTCOME), default: AUDIT_OUTCOME.SUCCESS },
    changes: { type: mongoose.Schema.Types.Mixed, select: false }, // small before/after summary, no secrets
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 300 },
    requestId: { type: String, maxlength: 64 },
  },
  schemaOptions({ timestamps: { createdAt: true, updatedAt: false }, hide: ['changes'] }),
);

auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ 'entity.kind': 1, 'entity.id': 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ outcome: 1, createdAt: -1 });
auditLogSchema.plugin(immutableRecords);

export const AuditLog = defineModel('AuditLog', auditLogSchema);
