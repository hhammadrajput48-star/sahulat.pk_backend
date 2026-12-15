import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { idempotencyKeySchema } from './payments.validators.js';
import * as service from './refunds.service.js';

const idOf = (req) => req.valid.params.id;
const audit = (req, action, refund, changes) =>
  recordAudit(req, { action, entity: { kind: 'Refund', id: refund._id }, changes });

export function presentRefund(refund) {
  const j = refund.toJSON();
  return {
    id: j.id,
    paymentOrder: j.paymentOrder,
    booking: j.booking,
    amountPaisa: j.amountPaisa,
    reason: j.reason,
    details: j.details,
    status: j.status,
    decisionNote: j.decisionNote,
    decidedAt: j.decidedAt,
    completedAt: j.completedAt,
    createdAt: j.createdAt,
  };
}

export async function request(req, res) {
  const parsed = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
  if (!parsed.success) {
    throw AppError.badRequest('A valid Idempotency-Key header is required', {
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }
  const { refund, replayed } = await service.requestRefund(
    req.user.id,
    req.valid.body,
    parsed.data,
  );
  if (!replayed)
    await audit(req, 'refund.request', refund, {
      amountPaisa: refund.amountPaisa,
      reason: refund.reason,
    });
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: 'Refund requested. We will review it shortly.',
    data: { refund: presentRefund(refund) },
  });
}

export async function listMine(req, res) {
  const { items, meta } = await service.listMyRefunds(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { refunds: items.map(presentRefund) }, meta });
}

export async function adminList(req, res) {
  const { items, meta } = await service.adminListRefunds(req.valid.query);
  return sendSuccess(res, { data: { refunds: items.map(presentRefund) }, meta });
}

export async function adminGet(req, res) {
  return sendSuccess(res, {
    data: { refund: presentRefund(await service.adminGetRefund(idOf(req))) },
  });
}

export async function adminApprove(req, res) {
  const refund = await service.approveRefund(req.user.id, idOf(req), req.valid.body);
  await audit(req, 'refund.approve', refund, {
    amountPaisa: refund.amountPaisa,
    platformAbsorbs: req.valid.body.platformAbsorbs,
  });
  return sendSuccess(res, { message: 'Refund completed', data: { refund: presentRefund(refund) } });
}

export async function adminReject(req, res) {
  const refund = await service.rejectRefund(req.user.id, idOf(req), req.valid.body.note);
  await audit(req, 'refund.reject', refund, { note: req.valid.body.note });
  return sendSuccess(res, { message: 'Refund rejected', data: { refund: presentRefund(refund) } });
}
