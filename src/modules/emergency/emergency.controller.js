import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { presentForCustomer } from './emergency.presenter.js';
import * as service from './emergency.service.js';
import { idempotencyKeySchema } from './emergency.validators.js';

const scheduler = (req) => req.app.locals.emergencyScheduler;
const idOf = (req) => req.valid.params.id;

export async function create(req, res) {
  let idempotencyKey;
  const header = req.get('idempotency-key');
  if (header !== undefined) {
    const parsed = idempotencyKeySchema.safeParse(header);
    if (!parsed.success) {
      throw AppError.unprocessable('Validation failed', [
        { field: 'header.idempotency-key', message: parsed.error.issues[0].message },
      ]);
    }
    idempotencyKey = parsed.data;
  }
  const { request, replay } = await service.createRequest(req.user.id, req.valid.body, {
    scheduler: scheduler(req),
    idempotencyKey,
  });
  return sendSuccess(res, {
    statusCode: replay ? 200 : 201,
    message: replay
      ? 'This request was already received'
      : 'Emergency request received. We are finding a worker now.',
    data: { request: presentForCustomer(request) },
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listMine(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { requests: items }, meta });
}

export async function get(req, res) {
  return sendSuccess(res, { data: { request: await service.getForUser(req.user, idOf(req)) } });
}

export async function cancel(req, res) {
  const request = await service.cancelRequest(req.user.id, idOf(req), req.valid.body.reason, {
    scheduler: scheduler(req),
  });
  return sendSuccess(res, { message: 'Emergency request cancelled', data: { request } });
}

export async function offers(req, res) {
  return sendSuccess(res, { data: { offers: await service.listOffers(req.user.id) } });
}

export async function accept(req, res) {
  const { request, bookingId } = await service.acceptOffer(req.user.id, idOf(req), req.valid.body, {
    scheduler: scheduler(req),
  });
  return sendSuccess(res, {
    message: 'You have the job. Please head to the customer now.',
    data: { request, bookingId },
  });
}

export async function reject(req, res) {
  await service.rejectOffer(req.user.id, idOf(req), { scheduler: scheduler(req) });
  return sendSuccess(res, { message: 'Offer declined' });
}

export async function updateEta(req, res) {
  return sendSuccess(res, {
    message: 'Arrival time updated',
    data: { request: await service.setEta(req.user.id, idOf(req), req.valid.body) },
  });
}

export async function withdraw(req, res) {
  await service.withdrawAssigned(req.user.id, idOf(req), req.valid.body.reason, {
    scheduler: scheduler(req),
  });
  return sendSuccess(res, { message: 'You have withdrawn. We are finding another worker.' });
}

// ----- admin -----
export async function adminList(req, res) {
  const { items, meta } = await service.listForAdmin(req.valid.query);
  return sendSuccess(res, { data: { requests: items }, meta });
}

export async function adminGet(req, res) {
  return sendSuccess(res, { data: { request: await service.getForAdmin(idOf(req)) } });
}

export async function jobStats(req, res) {
  return sendSuccess(res, { data: await scheduler(req).stats() });
}
