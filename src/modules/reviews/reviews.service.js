import mongoose from 'mongoose';
import { BOOKING_STATUS, REVIEW_STATUS as RS } from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { Booking, Review, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { createNotification } from '../notifications/notifications.service.js';

// Published and flagged reviews are visible and counted; hidden and removed ones are not.
const VISIBLE = [RS.PUBLISHED, RS.FLAGGED];
const notFound = () => AppError.notFound('Review not found');

// The worker's average is always recalculated from the reviews themselves, so it can never drift.
export async function recomputeWorkerRating(workerId) {
  const [row] = await Review.aggregate([
    { $match: { worker: new mongoose.Types.ObjectId(String(workerId)), status: { $in: VISIBLE } } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await WorkerProfile.updateOne(
    { user: workerId },
    {
      $set: {
        ratingAverage: row ? Math.round(row.average * 100) / 100 : 0,
        ratingCount: row?.count ?? 0,
      },
    },
  );
}

async function safeNotify(args) {
  try {
    await createNotification(args);
  } catch (err) {
    logger.warn({ err }, 'Review notification failed');
  }
}

export async function createReview(customerId, { bookingId, rating, comment }) {
  const booking = await Booking.findOne({ _id: bookingId, customer: customerId });
  if (!booking) throw AppError.notFound('Booking not found');
  if (booking.status !== BOOKING_STATUS.COMPLETED || !booking.worker) {
    throw AppError.conflict('You can review a booking only after the work is completed', {
      code: 'BOOKING_NOT_COMPLETED',
    });
  }
  let review;
  try {
    review = await Review.create({
      booking: booking._id,
      customer: customerId,
      worker: booking.worker,
      rating,
      ...(comment ? { comment } : {}),
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw AppError.conflict('You already reviewed this booking', { code: 'ALREADY_REVIEWED' });
    }
    throw err;
  }
  await recomputeWorkerRating(booking.worker);
  await safeNotify({
    userId: booking.worker,
    type: 'review',
    title: 'New review',
    body: `A customer rated your work ${rating} out of 5.`,
    entity: { kind: 'review', id: review._id },
  });
  return review;
}

export async function listForWorker(workerId, { page, limit }) {
  const profile = await WorkerProfile.findOne({ user: workerId, deletedAt: null }).select(
    'ratingAverage ratingCount',
  );
  if (!profile) throw AppError.notFound('Worker not found');
  const filter = { worker: workerId, status: mongoose.trusted({ $in: VISIBLE }) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('customer', 'fullName'),
    Review.countDocuments(filter),
  ]);
  return {
    items,
    summary: { average: profile.ratingAverage, count: profile.ratingCount },
    meta: pageMeta({ page, limit, total }),
  };
}

export async function listMine(user, { page, limit }, side) {
  const filter = { [side]: user.id };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('customer', 'fullName'),
    Review.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// One reply per review, from the worker who was reviewed, while the review is visible.
export async function reply(workerId, id, message) {
  const review = await Review.findOneAndUpdate(
    {
      _id: id,
      worker: workerId,
      status: mongoose.trusted({ $in: VISIBLE }),
      'workerReply.message': mongoose.trusted({ $exists: false }),
    },
    { $set: { workerReply: { message, at: new Date() } } },
    { returnDocument: 'after' },
  ).populate('customer', 'fullName');
  if (!review) {
    if (!(await Review.exists({ _id: id, worker: workerId }))) throw notFound();
    throw AppError.conflict('You cannot reply to this review (already replied or hidden)', {
      code: 'CANNOT_REPLY',
    });
  }
  return review;
}

// A worker can REPORT an unfair review. It stays visible and counted until an admin decides, so reporting
// can never be used to make a bad review disappear.
export async function flag(workerId, id, reason) {
  const review = await Review.findOneAndUpdate(
    { _id: id, worker: workerId, status: RS.PUBLISHED },
    { $set: { status: RS.FLAGGED, moderation: { by: workerId, at: new Date(), reason } } },
    { returnDocument: 'after' },
  ).populate('customer', 'fullName');
  if (!review) {
    if (!(await Review.exists({ _id: id, worker: workerId }))) throw notFound();
    throw AppError.conflict('This review cannot be reported', { code: 'CANNOT_FLAG' });
  }
  return review;
}

// ---- admin -------------------------------------------------------------------------------------

export async function adminList({ page, limit, status, workerId }) {
  const filter = { ...(status ? { status } : {}), ...(workerId ? { worker: workerId } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('customer', 'fullName'),
    Review.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function moderate(adminId, id, { action, reason }) {
  const status = { hide: RS.HIDDEN, remove: RS.REMOVED, restore: RS.PUBLISHED }[action];
  const review = await Review.findOneAndUpdate(
    // a removed review is final
    { _id: id, status: mongoose.trusted({ $ne: RS.REMOVED }) },
    { $set: { status, moderation: { by: adminId, at: new Date(), reason } } },
    { returnDocument: 'after' },
  ).populate('customer', 'fullName');
  if (!review) {
    if (!(await Review.exists({ _id: id }))) throw notFound();
    throw AppError.conflict('A removed review cannot be changed', { code: 'REVIEW_REMOVED' });
  }
  await recomputeWorkerRating(review.worker);
  return review;
}
