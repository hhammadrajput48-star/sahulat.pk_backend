import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as service from './commissions.service.js';

export async function listMine(req, res) {
  const { items, meta } = await service.listMyCommissions(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { commissions: items }, meta });
}

export async function adminList(req, res) {
  const { items, meta } = await service.adminListCommissions(req.valid.query);
  return sendSuccess(res, { data: { commissions: items }, meta });
}

export async function listRules(req, res) {
  const { items, meta } = await service.listRules(req.valid.query);
  return sendSuccess(res, { data: { rules: items }, meta });
}

export async function createRule(req, res) {
  const rule = await service.createRule(req.user.id, req.valid.body);
  await recordAudit(req, {
    action: 'commission_rule.create',
    entity: { kind: 'CommissionRule', id: rule._id },
    changes: { rateBps: rule.rateBps, category: rule.category ? String(rule.category) : null },
  });
  return sendSuccess(res, { statusCode: 201, message: 'Commission rule created', data: { rule } });
}

export async function deactivateRule(req, res) {
  const rule = await service.deactivateRule(req.valid.params.id);
  await recordAudit(req, {
    action: 'commission_rule.deactivate',
    entity: { kind: 'CommissionRule', id: rule._id },
  });
  return sendSuccess(res, { message: 'Commission rule deactivated', data: { rule } });
}
