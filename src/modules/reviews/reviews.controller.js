import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentReview } from './reviews.presenter.js';
import * as service from './reviews.service.js';

export async function create(req, res) {
  const review = await service.createReview(req.user.id, req.valid.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Thank you for your review',
    data: { review: presentReview(review, 'owner') },
  });
}

export async function forWorker(req, res) {
  const { items, summary, meta } = await service.listForWorker(
    req.valid.params.workerId,
    req.valid.query,
  );
  return sendSuccess(res, { data: { reviews: items.map((r) => presentReview(r)), summary }, meta });
}

export async function mine(req, res) {
  const { items, meta } = await service.listMine(req.user, req.valid.query, 'customer');
  return sendSuccess(res, { data: { reviews: items.map((r) => presentReview(r, 'owner')) }, meta });
}

export async function received(req, res) {
  const { items, meta } = await service.listMine(req.user, req.valid.query, 'worker');
  return sendSuccess(res, { data: { reviews: items.map((r) => presentReview(r, 'owner')) }, meta });
}

export async function reply(req, res) {
  const review = await service.reply(req.user.id, req.valid.params.id, req.valid.body.message);
  return sendSuccess(res, {
    message: 'Reply added',
    data: { review: presentReview(review, 'owner') },
  });
}

export async function flag(req, res) {
  const review = await service.flag(req.user.id, req.valid.params.id, req.valid.body.reason);
  return sendSuccess(res, {
    message: 'Review reported. It stays visible until an admin decides.',
    data: { review: presentReview(review, 'owner') },
  });
}

export async function adminList(req, res) {
  const { items, meta } = await service.adminList(req.valid.query);
  return sendSuccess(res, { data: { reviews: items.map((r) => presentReview(r, 'admin')) }, meta });
}

export async function adminModerate(req, res) {
  const review = await service.moderate(req.user.id, req.valid.params.id, req.valid.body);
  await recordAudit(req, {
    action: `review.${req.valid.body.action}`,
    entity: { kind: 'Review', id: review._id },
    changes: { reason: req.valid.body.reason, status: review.status },
  });
  return sendSuccess(res, {
    message: 'Review updated',
    data: { review: presentReview(review, 'admin') },
  });
}
