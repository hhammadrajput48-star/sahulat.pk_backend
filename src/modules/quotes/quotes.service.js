import mongoose from 'mongoose';
import { USER_STATUS } from '../../config/constants.js';
import { BOOKING_MODE, BOOKING_STATUS as S, QUOTE_STATUS as Q } from '../../config/enums.js';
import { Booking, Quote, User, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { getCommissionRateBps, splitAmount } from './commission.service.js';

export const MAX_QUOTES_PER_BOOKING = 50;
const DEFAULT_QUOTE_VALIDITY_MS = 3 * 86_400_000;

const quoteUnavailable = () =>
  AppError.conflict('This quote is no longer available', { code: 'QUOTE_UNAVAILABLE' });

// ---------- worker side ----------

async function assertCanQuote(workerId, booking) {
  const profile = await WorkerProfile.findOne({ user: workerId, isListed: true, deletedAt: null });
  if (!profile) throw AppError.forbidden('Your worker profile is not active');

  const open = booking.status === S.OPEN && (!booking.expiresAt || booking.expiresAt > new Date());
  const eligible =
    booking.mode === BOOKING_MODE.DIRECT
      ? String(booking.requestedWorker) === String(workerId)
      : profile.categories.some((c) => String(c) === String(booking.category));
  // Bookings a worker cannot see look exactly like bookings that do not exist.
  if (!eligible) throw AppError.notFound('Booking not found');
  if (!open)
    throw AppError.conflict('This booking is no longer accepting quotes', {
      code: 'BOOKING_CLOSED',
    });
}

export async function createQuote(workerId, bookingId, data) {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw AppError.notFound('Booking not found');
  await assertCanQuote(workerId, booking);

  if ((await Quote.countDocuments({ booking: bookingId })) >= MAX_QUOTES_PER_BOOKING) {
    throw AppError.conflict('This booking has received the maximum number of quotes', {
      code: 'QUOTE_LIMIT',
    });
  }
  try {
    return await Quote.create({
      ...data,
      booking: bookingId,
      worker: workerId,
      validUntil: data.validUntil ?? new Date(Date.now() + DEFAULT_QUOTE_VALIDITY_MS),
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw AppError.conflict(
        'You have already quoted this booking. Update your existing quote instead.',
        {
          code: 'QUOTE_EXISTS',
        },
      );
    }
    throw err;
  }
}

async function findOwnQuote(workerId, quoteId) {
  const quote = await Quote.findOne({ _id: quoteId, worker: workerId });
  if (!quote) throw AppError.notFound('Quote not found');
  return quote;
}

const assertEditable = async (quote) => {
  const booking = await Booking.findById(quote.booking);
  if (quote.status !== Q.PENDING || !booking || booking.status !== S.OPEN) {
    throw AppError.conflict('This quote can no longer be changed', { code: 'QUOTE_LOCKED' });
  }
};

export async function updateQuote(workerId, quoteId, data) {
  const quote = await findOwnQuote(workerId, quoteId);
  await assertEditable(quote);
  Object.assign(quote, data);
  await quote.save(); // re-checks that line items add up to the amount
  return quote;
}

export async function withdrawQuote(workerId, quoteId) {
  await findOwnQuote(workerId, quoteId);
  const quote = await Quote.findOneAndUpdate(
    { _id: quoteId, worker: workerId, status: Q.PENDING },
    { $set: { status: Q.WITHDRAWN, respondedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!quote)
    throw AppError.conflict('Only pending quotes can be withdrawn', { code: 'QUOTE_LOCKED' });
  return quote;
}

export async function listMyQuotes(workerId, { page, limit, status }) {
  const filter = { worker: workerId };
  if (status) filter.status = status;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Quote.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Quote.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// ---------- customer side ----------

async function ownedBooking(customerId, bookingId) {
  const booking = await Booking.findOne({ _id: bookingId, customer: customerId });
  if (!booking) throw AppError.notFound('Booking not found');
  return booking;
}

// Quotes for one booking with each worker's public track record, so they can be compared.
export async function listQuotesForBooking(customerId, bookingId, { sort, page, limit }) {
  await ownedBooking(customerId, bookingId);
  const quotes = await Quote.find({
    booking: bookingId,
    status: mongoose.trusted({ $ne: Q.WITHDRAWN }),
  });

  const profiles = await WorkerProfile.find({
    user: mongoose.trusted({ $in: quotes.map((q) => q.worker) }),
  }).populate('user', 'fullName');
  const profileOf = new Map(profiles.map((p) => [String(p.user._id), p]));

  const now = new Date();
  const rows = quotes.map((q) => {
    const p = profileOf.get(String(q.worker));
    return {
      quote: { ...q.toJSON(), isExpired: q.status === Q.PENDING && q.validUntil <= now },
      worker: p && {
        userId: p.user._id,
        profileId: p._id,
        fullName: p.user.fullName,
        ratingAverage: p.ratingAverage,
        ratingCount: p.ratingCount,
        completedJobs: p.completedJobs,
        verificationLevel: p.verificationLevel,
      },
    };
  });

  const by = {
    amount_asc: (a, b) => a.quote.amountPaisa - b.quote.amountPaisa,
    amount_desc: (a, b) => b.quote.amountPaisa - a.quote.amountPaisa,
    rating: (a, b) =>
      (b.worker?.ratingAverage ?? 0) - (a.worker?.ratingAverage ?? 0) ||
      a.quote.amountPaisa - b.quote.amountPaisa,
    newest: (a, b) => new Date(b.quote.createdAt) - new Date(a.quote.createdAt),
  };
  rows.sort(by[sort]); // at most MAX_QUOTES_PER_BOOKING rows, so sorting in memory is fine

  const { skip } = toPagination({ page, limit });
  return {
    items: rows.slice(skip, skip + limit),
    meta: pageMeta({ page, limit, total: rows.length }),
  };
}

export async function rejectQuote(customerId, quoteId) {
  const quote = await Quote.findById(quoteId);
  if (!quote) throw AppError.notFound('Quote not found');
  await ownedBooking(customerId, quote.booking);
  const rejected = await Quote.findOneAndUpdate(
    { _id: quoteId, status: Q.PENDING },
    { $set: { status: Q.REJECTED, respondedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!rejected) throw quoteUnavailable();
  return rejected;
}

// Accepting a quote changes the quote, the booking and the other quotes together (one transaction), and
// snapshots the agreed price and the platform commission on the booking.
export async function acceptQuote(customerId, quoteId) {
  const quote = await Quote.findById(quoteId);
  if (!quote) throw AppError.notFound('Quote not found');
  const booking = await ownedBooking(customerId, quote.booking);

  const worker = await User.findById(quote.worker).select('status');
  if (!worker || worker.status !== USER_STATUS.ACTIVE) {
    throw AppError.conflict('This worker is no longer available', { code: 'WORKER_UNAVAILABLE' });
  }

  return withTransaction(async (session) => {
    const now = new Date();
    const accepted = await Quote.findOneAndUpdate(
      { _id: quoteId, status: Q.PENDING, validUntil: mongoose.trusted({ $gt: now }) },
      { $set: { status: Q.ACCEPTED, respondedAt: now } },
      { returnDocument: 'after', session },
    );
    if (!accepted) throw quoteUnavailable();

    const { rateBps } = await getCommissionRateBps(booking.category, { session, now });
    const { commissionAmountPaisa, workerEarningPaisa } = splitAmount(
      accepted.amountPaisa,
      rateBps,
    );

    const assigned = await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        customer: customerId,
        status: S.OPEN,
        expiresAt: mongoose.trusted({ $gt: now }),
      },
      {
        $set: {
          status: S.ASSIGNED,
          worker: accepted.worker,
          acceptedQuote: accepted._id,
          'pricing.totalAmountPaisa': accepted.amountPaisa,
          'pricing.emergencyChargePaisa': 0,
          'pricing.commissionRateBps': rateBps,
          'pricing.commissionAmountPaisa': commissionAmountPaisa,
          'pricing.workerEarningPaisa': workerEarningPaisa,
          'pricing.currency': 'PKR',
        },
        $push: {
          statusHistory: { $each: [{ status: S.ASSIGNED, by: customerId, at: now }], $slice: -100 },
        },
      },
      { returnDocument: 'after', session },
    );
    if (!assigned)
      throw AppError.conflict('This booking is no longer open', { code: 'BOOKING_CLOSED' });

    await Quote.updateMany(
      { booking: booking._id, _id: mongoose.trusted({ $ne: accepted._id }), status: Q.PENDING },
      { $set: { status: Q.REJECTED, respondedAt: now } },
      { session },
    );
    return { booking: assigned, quote: accepted };
  });
}
