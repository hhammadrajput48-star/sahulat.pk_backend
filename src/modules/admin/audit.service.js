import { logger } from '../../config/logger.js';
import { AuditLog } from '../../models/index.js';

// Records who did what (never secrets). A failed audit write is logged loudly but does not undo the
// action that already succeeded.
export async function recordAudit(req, { action, entity, outcome = 'success', changes }) {
  try {
    await AuditLog.create({
      actor: req.user?.id,
      actorRole: req.user?.role,
      action,
      entity,
      outcome,
      changes,
      ip: req.ip,
      userAgent: req.get('user-agent')?.slice(0, 300),
      requestId: req.id,
    });
  } catch (err) {
    logger.error({ err, action }, 'Failed to write audit log entry');
  }
}
