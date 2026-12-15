import mongoose from 'mongoose';
import { ROLES } from '../../config/constants.js';
import {
  BOOKING_MODE,
  BOOKING_STATUS as S,
  EMERGENCY_STATUS,
  QUOTE_STATUS,
} from '../../config/enums.js';
import { Address, Booking, Category, Quote, Service, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { closeEmergencyForBooking } from '../emergency/emergency.release.js';
import { notifyWorkerPaid, settleBooking } from '../payments/settlement.service.js';
import { presentBooking, presentFeedItem } from './bookings.presenter.js';

export const MAX_OPEN_BOOKINGS = 20;
export const OPEN_DAYS = 7;
const DAY_MS = 86_400_000;

const fieldError = (field, message) =>
  AppError.unprocessable('Validation failed', [{ field: `body.${field}`, message }]);
const invalidState = () =>
  AppError.conflict('This booking cannot be changed from its current state', {
    code: 'INVALID_STATE',
  });

// ---------- creating ----------

function addressSnapshot(address) {
  const a = address.toObject();
  return {
    line1: a.line1,
    line2: a.line2,
    area: a.area,
    city: a.city,
    postalCode: a.postalCode,
    ...(a.location ? { location: a.location } : {}),
  };
}

export async function createBooking(customerId, input) {
  const { categoryId, serviceId, addressId, requestedWorkerId, ...fields } = input;

  const category = await Category.findOne({ _id: categoryId, isActive: true });
  if (!category) throw fieldError('categoryId', 'Category does not exist or is inactive');

  if (
    serviceId &&
    !(await Service.exists({ _id: serviceId, category: categoryId, isActive: true }))
  ) {
    throw fieldError('serviceId', 'Service does not exist in this category');
  }

  // The address must belong to this customer; another user's address looks exactly like a missing one.
  const address = await Address.findOne({ _id: addressId, user: customerId, deletedAt: null });
  if (!address) throw fieldError('addressId', 'Address not found');

  let requestedWorker;
  if (requestedWorkerId) {
    const profile = await WorkerProfile.findOne({
      user: requestedWorkerId,
      isListed: true,
      deletedAt: null,
      categories: categoryId,
    }).populate('user', 'status');
    if (!profile || profile.user?.status !== 'active') {
      throw fieldError(
        'requestedWorkerId',
        'This worker is not available for the selected category',
      );
    }
    requestedWorker = profile.user._id;
  }

  const open = await Booking.countDocuments({ customer: customerId, status: S.OPEN });
  if (open >= MAX_OPEN_BOOKINGS) {
    throw AppError.conflict(`You can have up to ${MAX_OPEN_BOOKINGS} open bookings`, {
      code: 'BOOKING_LIMIT',
    });
  }

  const now = new Date();
  return Booking.create({
    ...fields,
    customer: customerId,
    category: category._id,
    service: serviceId,
    sourceAddress: address._id,
    address: addressSnapshot(address),
    mode: requestedWorker ? BOOKING_MODE.DIRECT : BOOKING_MODE.OPEN,
    requestedWorker,
    status: S.OPEN,
    statusHistory: [{ status: S.OPEN, by: customerId, at: now }],
    expiresAt: new Date(now.getTime() + OPEN_DAYS * DAY_MS),
  });
}

// ---------- reading ----------

export async function listMyBookings(user, { page, limit, status }) {
  const filter = { [user.role === ROLES.WORKER ? 'worker' : 'customer']: user.id };
  if (status) filter.status = status;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Booking.countDocuments(filter),
  ]);
  const view = user.role === ROLES.WORKER ? 'assigned' : 'full';
  return {
    items: items.map((b) => presentBooking(b, view)),
    meta: pageMeta({ page, limit, total }),
  };
}

const noItems = (page, limit) => ({ items: [], meta: pageMeta({ page, limit, total: 0 }) });

// Open jobs a worker may quote on: matching their categories (and areas, if they set any), plus direct
// requests addressed to them. Exact addresses are never included.
export async function listAvailable(workerId, { page, limit, category }) {
  const profile = await WorkerProfile.findOne({ user: workerId, isListed: true, deletedAt: null });
  if (!profile) return noItems(page, limit);

  const categories = category
    ? profile.categories.filter((c) => String(c) === category)
    : profile.categories;
  if (categories.length === 0) return noItems(page, limit);

  const openClause = { mode: BOOKING_MODE.OPEN };
  if (profile.serviceAreas.length)
    openClause['address.area'] = mongoose.trusted({ $in: profile.serviceAreas });

  const filter = {
    status: S.OPEN,
    expiresAt: mongoose.trusted({ $gt: new Date() }),
    category: mongoose.trusted({ $in: categories }),
    $or: [openClause, { mode: BOOKING_MODE.DIRECT, requestedWorker: workerId }],
  };
  const collation = { locale: 'en', strength: 2 }; // area names match regardless of letter case
  const { skip } = toPagination({ page, limit });

  const [bookings, total] = await Promise.all([
    Booking.find(filter).collation(collation).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Booking.countDocuments(filter).collation(collation),
  ]);

  const ids = bookings.map((b) => b._id);
  const [counts, mine] = await Promise.all([
    Quote.aggregate([
      { $match: { booking: { $in: ids }, status: QUOTE_STATUS.PENDING } },
      { $group: { _id: '$booking', n: { $sum: 1 } } },
    ]),
    Quote.find({ worker: workerId, booking: mongoose.trusted({ $in: ids }) }),
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
  const mineOf = new Map(mine.map((q) => [String(q.booking), q]));

  return {
    items: bookings.map((b) =>
      presentFeedItem(b, {
        quoteCount: countOf.get(String(b._id)) ?? 0,
        myQuote: mineOf.get(String(b._id)),
      }),
    ),
    meta: pageMeta({ page, limit, total }),
  };
}

export async function getBookingForUser(user, id) {
  if (user.role === ROLES.CUSTOMER) {
    const booking = await Booking.findOne({ _id: id, customer: user.id });
    if (!booking) throw AppError.notFound('Booking not found');
    return presentBooking(booking, 'full');
  }

  const booking = await Booking.findById(id);
  if (!booking) throw AppError.notFound('Booking not found');
  if (String(booking.worker) === user.id) return presentBooking(booking, 'assigned');

  const myQuote = await Quote.findOne({ booking: id, worker: user.id });
  let mayView = Boolean(myQuote);
  if (!mayView && booking.status === S.OPEN) {
    mayView =
      String(booking.requestedWorker) === user.id ||
      (booking.mode === BOOKING_MODE.OPEN &&
        Boolean(
          await WorkerProfile.exists({
            user: user.id,
            isListed: true,
            categories: booking.category,
          }),
        ));
  }
  if (!mayView) throw AppError.notFound('Booking not found');

  return presentBooking(booking, 'limited', {
    myQuote: myQuote
      ? { id: myQuote._id, status: myQuote.status, amountPaisa: myQuote.amountPaisa }
      : null,
  });
}

export async function listAllForAdmin({ page, limit, status, category }) {
  const filter = {};
  if (status) filter.status = status;
  if (category) filter.category = category;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Booking.countDocuments(filter),
  ]);
  return {
    items: items.map((b) => presentBooking(b, 'full')),
    meta: pageMeta({ page, limit, total }),
  };
}

export async function getForAdmin(id) {
  const booking = await Booking.findById(id);
  if (!booking) throw AppError.notFound('Booking not found');
  return presentBooking(booking, 'full');
}

// ---------- state changes ----------
// Every change is ONE atomic conditional update ("only if it is still in state X, owned by Y"), so two
// requests racing each other can never both win.

async function transition({ filter, from, to, set = {}, unset, by, note, session }) {
  const update = {
    $set: { status: to, ...set },
    $push: { statusHistory: { $each: [{ status: to, by, note, at: new Date() }], $slice: -100 } },
  };
  if (unset) update.$unset = unset;
  const updated = await Booking.findOneAndUpdate(
    { ...filter, status: Array.isArray(from) ? mongoose.trusted({ $in: from }) : from },
    update,
    { returnDocument: 'after', session },
  );
  if (!updated) throw invalidState();
  return updated;
}

async function assertOwned(field, userId, id) {
  if (!(await Booking.exists({ _id: id, [field]: userId })))
    throw AppError.notFound('Booking not found');
}

export async function cancelBooking(customerId, id, reason) {
  await assertOwned('customer', customerId, id);
  const now = new Date();
  return withTransaction(async (session) => {
    const booking = await transition({
      filter: { _id: id, customer: customerId, paymentStatus: 'unpaid' }, // paid bookings need the refund flow
      from: [S.OPEN, S.ASSIGNED],
      to: S.CANCELLED,
      set: { cancelledAt: now, cancelledBy: customerId, cancellationReason: reason },
      by: customerId,
      note: reason,
      session,
    });
    await closeEmergencyForBooking(booking, EMERGENCY_STATUS.CANCELLED, { session });
    await Quote.updateMany(
      { booking: id, status: QUOTE_STATUS.PENDING },
      { $set: { status: QUOTE_STATUS.REJECTED, respondedAt: now } },
      { session },
    );
    return booking;
  });
}

// A worker backs out of an accepted job: the booking returns to "open" so the customer can get new quotes.
export async function withdrawFromBooking(workerId, id, reason) {
  await assertOwned('worker', workerId, id);
  if (await Booking.exists({ _id: id, mode: BOOKING_MODE.EMERGENCY })) {
    throw AppError.conflict('Withdraw from an emergency job using the emergency endpoint', {
      code: 'USE_EMERGENCY_WITHDRAW',
    });
  }
  const now = new Date();
  return withTransaction(async (session) => {
    const booking = await transition({
      filter: { _id: id, worker: workerId, paymentStatus: 'unpaid' },
      from: S.ASSIGNED,
      to: S.OPEN,
      set: { mode: BOOKING_MODE.OPEN, expiresAt: new Date(now.getTime() + OPEN_DAYS * DAY_MS) },
      unset: { worker: 1, requestedWorker: 1, acceptedQuote: 1, pricing: 1 },
      by: workerId,
      note: reason ? `Worker withdrew: ${reason}` : 'Worker withdrew',
      session,
    });
    await Quote.updateMany(
      { booking: id, worker: workerId, status: QUOTE_STATUS.ACCEPTED },
      { $set: { status: QUOTE_STATUS.WITHDRAWN, respondedAt: now } },
      { session },
    );
    return booking;
  });
}

export async function startJob(workerId, id) {
  await assertOwned('worker', workerId, id);
  return transition({
    filter: { _id: id, worker: workerId },
    from: S.ASSIGNED,
    to: S.IN_PROGRESS,
    set: { startedAt: new Date() },
    by: workerId,
  });
}

export async function addProgress(workerId, id, { note, percent }) {
  await assertOwned('worker', workerId, id);
  const booking = await Booking.findOneAndUpdate(
    { _id: id, worker: workerId, status: S.IN_PROGRESS },
    {
      $push: {
        progressUpdates: { $each: [{ note, percent, by: workerId, at: new Date() }], $slice: -60 },
      },
    },
    { returnDocument: 'after' },
  );
  if (!booking) throw invalidState();
  return booking;
}

export async function completeJob(workerId, id) {
  await assertOwned('worker', workerId, id);
  return transition({
    filter: { _id: id, worker: workerId },
    from: S.IN_PROGRESS,
    to: S.AWAITING_CONFIRMATION,
    set: { completionRequestedAt: new Date() },
    by: workerId,
  });
}

export async function confirmCompletion(customerId, id) {
  await assertOwned('customer', customerId, id);
  const { booking, settled } = await withTransaction(async (session) => {
    const booking = await transition({
      filter: { _id: id, customer: customerId },
      from: S.AWAITING_CONFIRMATION,
      to: S.COMPLETED,
      set: { completedAt: new Date() },
      by: customerId,
      session,
    });
    await WorkerProfile.updateOne(
      { user: booking.worker },
      { $inc: { completedJobs: 1 } },
      { session },
    );
    await closeEmergencyForBooking(booking, EMERGENCY_STATUS.COMPLETED, { session });
    // Pays the worker's share into their wallet if the customer has already paid (no-op otherwise;
    // it runs again when the payment arrives).
    const settlement = await settleBooking(booking._id, { session });
    return { booking, settled: settlement.settled };
  });
  if (settled) await notifyWorkerPaid(booking);
  return booking;
}

export async function disputeBooking(customerId, id, reason) {
  await assertOwned('customer', customerId, id);
  return withTransaction(async (session) => {
    const booking = await transition({
      filter: { _id: id, customer: customerId },
      from: [S.IN_PROGRESS, S.AWAITING_CONFIRMATION],
      to: S.DISPUTED,
      by: customerId,
      note: reason,
      session,
    });
    await closeEmergencyForBooking(booking, EMERGENCY_STATUS.COMPLETED, { session });
    return booking;
  });
}
