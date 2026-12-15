import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  AVAILABILITY,
  BOOKING_MODE,
  BOOKING_STATUS as BS,
  EMERGENCY_RESPONSE as R,
  EMERGENCY_STATUS as S,
} from '../../config/enums.js';
import { Address, Booking, Category, EmergencyRequest, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { toPoint } from '../../utils/geo.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { getCommissionRateBps, splitAmount } from '../quotes/commission.service.js';
import { nextAttempt, radiusFor } from './emergency.dispatch.js';
import {
  presentForAdmin,
  presentForAssignedWorker,
  presentForCustomer,
  presentOffer,
} from './emergency.presenter.js';

const fieldError = (field, message) =>
  AppError.unprocessable('Validation failed', [{ field: `body.${field}`, message }]);
const notFound = () => AppError.notFound('Emergency request not found');
const unavailable = () =>
  AppError.conflict('This emergency request is no longer available', { code: 'OFFER_UNAVAILABLE' });

const notify = (scheduler, request, key, userId, title, body) =>
  scheduler.enqueueNotification({
    dedupeKey: `${key}-${request._id}-r${request.dispatch.round}`,
    userId,
    type: 'emergency',
    priority: 'high',
    title,
    body,
    entity: { kind: 'EmergencyRequest', id: String(request._id) },
  });

async function workerCard(userId) {
  const profile = await WorkerProfile.findOne({ user: userId }).populate('user', 'fullName');
  if (!profile) return undefined;
  return {
    userId: profile.user._id,
    fullName: profile.user.fullName,
    ratingAverage: profile.ratingAverage,
    ratingCount: profile.ratingCount,
    completedJobs: profile.completedJobs,
    verificationLevel: profile.verificationLevel,
  };
}

// ---------- customer ----------

export async function createRequest(customerId, input, { scheduler, idempotencyKey }) {
  const category = await Category.findOne({
    _id: input.categoryId,
    isActive: true,
    supportsEmergency: true,
  });
  if (!category)
    throw fieldError('categoryId', 'Emergency service is not available for this category');

  const address = await Address.findOne({
    _id: input.addressId,
    user: customerId,
    deletedAt: null,
  });
  if (!address) throw fieldError('addressId', 'Address not found');
  const a = address.toObject();
  const location = input.location ? toPoint(input.location) : a.location;
  if (!location)
    throw fieldError(
      'location',
      'A precise location is required: save one on the address or confirm your position',
    );

  const now = new Date();
  const visit = env.EMERGENCY_VISIT_FEE_PAISA;
  const surcharge = env.EMERGENCY_SURCHARGE_PAISA;

  let request;
  try {
    request = await EmergencyRequest.create({
      customer: customerId,
      category: category._id,
      address: {
        line1: a.line1,
        line2: a.line2,
        area: a.area,
        city: a.city,
        postalCode: a.postalCode,
        location,
      },
      description: input.description,
      status: S.SEARCHING,
      // One active emergency per customer and category, enforced by a unique index.
      activeKey: `${customerId}:${category._id}`,
      idempotencyKey,
      dispatch: {
        attempts: 0,
        round: 0,
        currentRadiusKm: radiusFor(1),
        maxRadiusKm: env.EMERGENCY_MAX_RADIUS_KM,
        workerTimeoutSeconds: env.EMERGENCY_WORKER_TIMEOUT_SECONDS,
      },
      // The fees are stored as separate components so the customer sees exactly what they are charged.
      charges: {
        visitFeePaisa: visit,
        emergencySurchargePaisa: surcharge,
        totalPaisa: visit + surcharge,
      },
      searchDeadlineAt: new Date(now.getTime() + env.EMERGENCY_SEARCH_MINUTES * 60_000),
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // A retry / double tap carrying the same Idempotency-Key is a replay of the SAME request, not a new one.
    // (Mongo may report the activeKey index first, so the replay check has to come first.)
    if (idempotencyKey) {
      const existing = await EmergencyRequest.findOne({ customer: customerId, idempotencyKey });
      if (existing) return { request: existing, replay: true };
    }
    throw AppError.conflict('You already have an active emergency request for this service', {
      code: 'EMERGENCY_ACTIVE',
    });
  }

  try {
    await scheduler.enqueueDispatch({ requestId: request._id, round: 0, attempt: 1 });
  } catch (err) {
    // The request exists; the periodic sweeper will start the search if the queue was briefly unavailable.
    logger.error({ err, requestId: String(request._id) }, 'Could not enqueue emergency dispatch');
  }
  return { request, replay: false };
}

export async function listMine(customerId, { page, limit, status }) {
  const filter = { customer: customerId };
  if (status) filter.status = status;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    EmergencyRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    EmergencyRequest.countDocuments(filter),
  ]);
  return { items: items.map((r) => presentForCustomer(r)), meta: pageMeta({ page, limit, total }) };
}

export async function getForUser(user, id) {
  if (user.role === 'customer') {
    const request = await EmergencyRequest.findOne({ _id: id, customer: user.id });
    if (!request) throw notFound();
    const worker = request.assignedWorker ? await workerCard(request.assignedWorker) : undefined;
    return presentForCustomer(request, { worker });
  }
  const request = await EmergencyRequest.findOne({ _id: id, 'candidates.worker': user.id });
  if (!request) throw notFound();
  if (String(request.assignedWorker) === user.id) return presentForAssignedWorker(request);
  const candidate = request.candidates.find((c) => String(c.worker) === user.id);
  return presentOffer(request, candidate);
}

export async function cancelRequest(customerId, id, reason, { scheduler }) {
  if (!(await EmergencyRequest.exists({ _id: id, customer: customerId }))) throw notFound();
  const now = new Date();

  const cancelled = await withTransaction(async (session) => {
    const request = await EmergencyRequest.findOneAndUpdate(
      {
        _id: id,
        customer: customerId,
        status: mongoose.trusted({ $in: [S.SEARCHING, S.ASSIGNED] }),
      },
      {
        $set: { status: S.CANCELLED, cancelledAt: now, cancellationReason: reason },
        $unset: { activeKey: 1 },
      },
      { returnDocument: 'before', session },
    );
    if (!request)
      throw AppError.conflict('This request can no longer be cancelled', { code: 'INVALID_STATE' });

    if (request.status === S.ASSIGNED) {
      // Work has not started: cancel the booking too. Once the worker has started, cancelling is refused.
      const booking = await Booking.findOneAndUpdate(
        {
          _id: request.booking,
          customer: customerId,
          status: BS.ASSIGNED,
          paymentStatus: 'unpaid',
        },
        {
          $set: {
            status: BS.CANCELLED,
            cancelledAt: now,
            cancelledBy: customerId,
            cancellationReason: reason,
          },
          $push: {
            statusHistory: {
              $each: [{ status: BS.CANCELLED, by: customerId, note: reason, at: now }],
              $slice: -100,
            },
          },
        },
        { session },
      );
      if (!booking)
        throw AppError.conflict('This request can no longer be cancelled', {
          code: 'INVALID_STATE',
        });
      await WorkerProfile.updateOne(
        { user: request.assignedWorker, availability: AVAILABILITY.BUSY },
        { $set: { availability: AVAILABILITY.AVAILABLE } },
        { session },
      );
    }
    return request;
  });

  if (cancelled.assignedWorker) {
    await notify(
      scheduler,
      cancelled,
      'cancelled',
      cancelled.assignedWorker,
      'Emergency cancelled',
      'The customer cancelled this emergency request.',
    );
  }
  return presentForCustomer(await EmergencyRequest.findById(id));
}

// ---------- worker ----------

export async function listOffers(workerId) {
  const oldest = new Date(Date.now() - env.EMERGENCY_WORKER_TIMEOUT_SECONDS * 1000);
  const requests = await EmergencyRequest.find({
    status: S.SEARCHING,
    candidates: mongoose.trusted({
      $elemMatch: {
        worker: new mongoose.Types.ObjectId(workerId),
        response: R.PENDING,
        notifiedAt: { $gt: oldest },
      },
    }),
  }).sort({ createdAt: -1 });
  return requests.map((r) =>
    presentOffer(
      r,
      r.candidates.find((c) => String(c.worker) === workerId && c.response === R.PENDING),
    ),
  );
}

export async function acceptOffer(workerId, id, { etaMinutes }, { scheduler }) {
  const existing = await EmergencyRequest.findOne({ _id: id, 'candidates.worker': workerId });
  if (!existing) throw notFound();

  // A worker who went offline / busy / was unlisted since being notified cannot take the job.
  const profile = await WorkerProfile.findOne({ user: workerId, isListed: true, deletedAt: null });
  if (!profile || profile.availability !== AVAILABILITY.AVAILABLE) {
    throw AppError.conflict('You are not available for emergency jobs right now', {
      code: 'WORKER_UNAVAILABLE',
    });
  }
  const category = await Category.findById(existing.category);

  const { claimed, booking } = await withTransaction(async (session) => {
    const now = new Date();
    const oldest = new Date(now.getTime() - existing.dispatch.workerTimeoutSeconds * 1000);

    // THE assignment: succeeds for exactly one worker, and only while their offer is still open.
    const request = await EmergencyRequest.findOneAndUpdate(
      {
        _id: id,
        status: S.SEARCHING,
        assignedWorker: null,
        candidates: mongoose.trusted({
          $elemMatch: {
            worker: new mongoose.Types.ObjectId(workerId),
            response: R.PENDING,
            notifiedAt: { $gt: oldest },
          },
        }),
      },
      {
        $set: {
          status: S.ASSIGNED,
          assignedWorker: workerId,
          assignedAt: now,
          'candidates.$.response': R.ACCEPTED,
          'candidates.$.respondedAt': now,
          // An ETA exists only if the worker states one; nothing is guessed.
          ...(etaMinutes
            ? {
                'eta.estimatedArrivalAt': new Date(now.getTime() + etaMinutes * 60_000),
                'eta.source': 'worker_reported',
                'eta.isReliable': true,
              }
            : {}),
        },
      },
      { returnDocument: 'after', session },
    );
    if (!request) throw unavailable();

    const { rateBps } = await getCommissionRateBps(request.category, { session, now });
    const { commissionAmountPaisa, workerEarningPaisa } = splitAmount(
      request.charges.totalPaisa,
      rateBps,
    );

    const [created] = await Booking.create(
      [
        {
          customer: request.customer,
          category: request.category,
          title: `Emergency: ${category?.name ?? 'service'}`.slice(0, 150),
          description: request.description,
          address: request.address.toObject(),
          mode: BOOKING_MODE.EMERGENCY,
          emergencyRequest: request._id,
          worker: workerId,
          status: BS.ASSIGNED,
          statusHistory: [
            { status: BS.ASSIGNED, by: workerId, note: 'Emergency request accepted', at: now },
          ],
          pricing: {
            totalAmountPaisa: request.charges.totalPaisa,
            emergencyChargePaisa: request.charges.emergencySurchargePaisa,
            commissionRateBps: rateBps,
            commissionAmountPaisa,
            workerEarningPaisa,
            currency: 'PKR',
          },
        },
      ],
      { session },
    );
    await EmergencyRequest.updateOne({ _id: id }, { $set: { booking: created._id } }, { session });
    // Everyone else who was asked: their offer is over.
    await EmergencyRequest.updateOne(
      { _id: id },
      { $set: { 'candidates.$[c].response': R.UNAVAILABLE, 'candidates.$[c].respondedAt': now } },
      { arrayFilters: [{ 'c.response': R.PENDING }], session },
    );
    await WorkerProfile.updateOne(
      { user: workerId },
      { $set: { availability: AVAILABILITY.BUSY } },
      { session },
    );
    return { claimed: request, booking: created };
  });

  await notify(
    scheduler,
    claimed,
    'assigned',
    claimed.customer,
    'A worker is on the way',
    'A worker accepted your emergency request.',
  );
  return {
    request: presentForAssignedWorker(await EmergencyRequest.findById(id)),
    bookingId: booking._id,
  };
}

export async function rejectOffer(workerId, id, { scheduler }) {
  const now = new Date();
  const request = await EmergencyRequest.findOneAndUpdate(
    {
      _id: id,
      status: S.SEARCHING,
      candidates: mongoose.trusted({
        $elemMatch: { worker: new mongoose.Types.ObjectId(workerId), response: R.PENDING },
      }),
    },
    { $set: { 'candidates.$.response': R.REJECTED, 'candidates.$.respondedAt': now } },
    { returnDocument: 'after' },
  );
  if (!request) {
    if (!(await EmergencyRequest.exists({ _id: id, 'candidates.worker': workerId })))
      throw notFound();
    throw unavailable();
  }

  // If everyone in this round has now answered, do not wait for the timeout: start the next round.
  const mine = [...request.candidates]
    .reverse()
    .find((c) => String(c.worker) === workerId && c.response === R.REJECTED);
  const stillWaiting = request.candidates.some(
    (c) => c.wave === mine.wave && c.response === R.PENDING,
  );
  if (!stillWaiting && request.dispatch.attempts === mine.wave) {
    await nextAttempt(
      { requestId: request._id, round: request.dispatch.round, attempt: mine.wave },
      scheduler,
      0,
    );
  }
}

export async function setEta(workerId, id, { etaMinutes }) {
  const request = await EmergencyRequest.findOneAndUpdate(
    { _id: id, assignedWorker: workerId, status: S.ASSIGNED },
    {
      $set: {
        'eta.estimatedArrivalAt': new Date(Date.now() + etaMinutes * 60_000),
        'eta.source': 'worker_reported',
        'eta.isReliable': true,
      },
    },
    { returnDocument: 'after' },
  );
  if (!request)
    throw (await EmergencyRequest.exists({ _id: id, assignedWorker: workerId }))
      ? unavailable()
      : notFound();
  return presentForAssignedWorker(request);
}

// The assigned worker cannot come after all: their booking is cancelled and the search restarts for the
// same customer (the worker is excluded from the new search).
export async function withdrawAssigned(workerId, id, reason, { scheduler }) {
  if (!(await EmergencyRequest.exists({ _id: id, assignedWorker: workerId }))) throw notFound();
  const now = new Date();

  const reopened = await withTransaction(async (session) => {
    const request = await EmergencyRequest.findOneAndUpdate(
      { _id: id, assignedWorker: workerId, status: S.ASSIGNED },
      {
        $set: {
          status: S.SEARCHING,
          'dispatch.attempts': 0,
          'dispatch.currentRadiusKm': radiusFor(1),
          searchDeadlineAt: new Date(now.getTime() + env.EMERGENCY_SEARCH_MINUTES * 60_000),
          'candidates.$[c].response': R.REJECTED,
          'candidates.$[c].respondedAt': now,
        },
        $inc: { 'dispatch.round': 1 },
        $unset: { assignedWorker: 1, assignedAt: 1, booking: 1, eta: 1 },
      },
      {
        returnDocument: 'after',
        session,
        arrayFilters: [{ 'c.worker': new mongoose.Types.ObjectId(workerId) }],
      },
    );
    if (!request)
      throw AppError.conflict('You can no longer withdraw from this request', {
        code: 'INVALID_STATE',
      });

    const booking = await Booking.findOneAndUpdate(
      { emergencyRequest: id, worker: workerId, status: BS.ASSIGNED, paymentStatus: 'unpaid' },
      {
        $set: {
          status: BS.CANCELLED,
          cancelledAt: now,
          cancelledBy: workerId,
          cancellationReason: reason ?? 'Worker withdrew',
        },
        $push: {
          statusHistory: {
            $each: [{ status: BS.CANCELLED, by: workerId, note: 'Worker withdrew', at: now }],
            $slice: -100,
          },
        },
      },
      { session },
    );
    if (!booking)
      throw AppError.conflict('You can no longer withdraw once the work has started', {
        code: 'INVALID_STATE',
      });
    return request;
  });

  await scheduler.enqueueDispatch({
    requestId: reopened._id,
    round: reopened.dispatch.round,
    attempt: 1,
  });
  await notify(
    scheduler,
    reopened,
    'withdrawn',
    reopened.customer,
    'Finding another worker',
    'Your worker could not come. We are looking for another one.',
  );
}

// ---------- admin ----------

export async function listForAdmin({ page, limit, status }) {
  const filter = status ? { status } : {};
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    EmergencyRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    EmergencyRequest.countDocuments(filter),
  ]);
  return { items: items.map(presentForAdmin), meta: pageMeta({ page, limit, total }) };
}

export async function getForAdmin(id) {
  const request = await EmergencyRequest.findById(id);
  if (!request) throw notFound();
  return presentForAdmin(request);
}
