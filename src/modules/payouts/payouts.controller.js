import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { idempotencyKeySchema } from '../payments/payments.validators.js';
import { presentPayout } from './payouts.presenter.js';
import * as service from './payouts.service.js';

const idOf = (req) => req.valid.params.id;
const audit = (req, action, payout, changes) =>
  recordAudit(req, { action, entity: { kind: 'Payout', id: payout._id }, changes });

export async function request(req, res) {
  const parsed = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
  if (!parsed.success) {
    throw AppError.badRequest('A valid Idempotency-Key header is required', {
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }
  const { payout, replayed } = await service.requestPayout(
    req.user.id,
    req.valid.body,
    parsed.data,
  );
  if (!replayed) await audit(req, 'payout.request', payout, { amountPaisa: payout.amountPaisa });
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: 'Payout requested. An admin will review it.',
    data: { payout: presentPayout(payout) },
  });
}

export async function listMine(req, res) {
  const { items, meta } = await service.listMyPayouts(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { payouts: items.map(presentPayout) }, meta });
}

export async function cancel(req, res) {
  const payout = await service.cancelPayout(req.user.id, idOf(req));
  await audit(req, 'payout.cancel', payout);
  return sendSuccess(res, { message: 'Payout cancelled', data: { payout: presentPayout(payout) } });
}

export async function adminList(req, res) {
  const { items, meta } = await service.adminListPayouts(req.valid.query);
  return sendSuccess(res, { data: { payouts: items.map(presentPayout) }, meta });
}

export async function adminGet(req, res) {
  return sendSuccess(res, {
    data: { payout: presentPayout(await service.adminGetPayout(idOf(req))) },
  });
}

export async function adminDestination(req, res) {
  const destination = await service.adminRevealDestination(idOf(req));
  await recordAudit(req, {
    action: 'payout.reveal_destination',
    entity: { kind: 'Payout', id: idOf(req) },
  });
  res.set('Cache-Control', 'no-store');
  return sendSuccess(res, { data: { destination } });
}

export async function adminApprove(req, res) {
  const payout = await service.approvePayout(req.user.id, idOf(req));
  await audit(req, 'payout.approve', payout);
  return sendSuccess(res, { message: 'Payout approved', data: { payout: presentPayout(payout) } });
}

export async function adminReject(req, res) {
  const payout = await service.rejectPayout(req.user.id, idOf(req), req.valid.body.reason);
  await audit(req, 'payout.reject', payout, { reason: req.valid.body.reason });
  return sendSuccess(res, { message: 'Payout rejected', data: { payout: presentPayout(payout) } });
}

export async function adminFail(req, res) {
  const payout = await service.failPayout(req.user.id, idOf(req), req.valid.body.reason);
  await audit(req, 'payout.fail', payout, { reason: req.valid.body.reason });
  return sendSuccess(res, {
    message: 'Payout marked as failed',
    data: { payout: presentPayout(payout) },
  });
}

export async function adminMarkPaid(req, res) {
  const payout = await service.markPaid(req.user.id, idOf(req), req.valid.body.providerReference);
  await audit(req, 'payout.mark_paid', payout, {
    providerReference: req.valid.body.providerReference,
  });
  return sendSuccess(res, {
    message: 'Payout marked as paid',
    data: { payout: presentPayout(payout) },
  });
}
