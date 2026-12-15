import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  AVAILABILITY,
  EMERGENCY_RESPONSE as R,
  EMERGENCY_STATUS as S,
  VERIFICATION_LEVEL as V,
} from '../../config/enums.js';
import { EmergencyRequest, User, WorkerProfile } from '../../models/index.js';

// ---------------------------------------------------------------------------------------------------------
// Dispatch engine. Every step is an atomic conditional update on the EmergencyRequest document, so running a
// job twice (BullMQ retry, duplicate delivery, a sweeper pass) can never notify twice or assign twice.
// ---------------------------------------------------------------------------------------------------------

const RANK = {
  [V.TRUSTED]: 4,
  [V.VERIFIED]: 3,
  [V.DOCUMENTS_SUBMITTED]: 2,
  [V.UNDER_REVIEW]: 1,
  [V.REGISTERED]: 0,
};
const round1 = (n) => Math.round(n * 10) / 10;
const SWEEP_GRACE_MS = 15_000;

// The search starts close and widens every attempt, e.g. 5 -> 11.7 -> 18.3 -> 25 km.
export function radiusFor(attempt) {
  const {
    EMERGENCY_INITIAL_RADIUS_KM: from,
    EMERGENCY_MAX_RADIUS_KM: to,
    EMERGENCY_MAX_ATTEMPTS: n,
  } = env;
  if (n === 1) return to;
  return round1(from + ((to - from) * (Math.min(attempt, n) - 1)) / (n - 1));
}

// Workers who may be offered this emergency: listed, taking emergencies, available now, offering the category,
// active account, and within BOTH the search radius and their own service radius. Nearest first.
export async function findCandidates(request, { radiusKm, excludeUserIds }) {
  return WorkerProfile.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: request.address.location.coordinates },
        distanceField: 'distanceMeters',
        maxDistance: radiusKm * 1000,
        spherical: true,
        query: {
          isListed: true,
          deletedAt: null,
          acceptsEmergency: true,
          availability: AVAILABILITY.AVAILABLE,
          categories: request.category,
          user: { $nin: excludeUserIds },
        },
      },
    },
    { $match: { $expr: { $lte: ['$distanceMeters', { $multiply: ['$serviceRadiusKm', 1000] }] } } },
    {
      $lookup: {
        from: User.collection.name,
        localField: 'user',
        foreignField: '_id',
        as: 'account',
        pipeline: [{ $project: { status: 1 } }],
      },
    },
    { $unwind: '$account' },
    { $match: { 'account.status': 'active' } },
    { $limit: 50 },
    {
      $project: {
        user: 1,
        distanceMeters: 1,
        verificationLevel: 1,
        ratingAverage: 1,
        serviceAreas: 1,
      },
    },
  ]);
}

// Priority: higher verification first, then workers who list the customer's area, then the closest, then the
// best rated. (Policy knob: tighten eligibility here, e.g. require "verified", if the business wants it.)
export function rankCandidates(rows, area) {
  const wanted = String(area ?? '').toLowerCase();
  const inArea = (row) => (row.serviceAreas ?? []).some((a) => a.toLowerCase() === wanted);
  return [...rows].sort(
    (a, b) =>
      RANK[b.verificationLevel] - RANK[a.verificationLevel] ||
      Number(inArea(b)) - Number(inArea(a)) ||
      a.distanceMeters - b.distanceMeters ||
      b.ratingAverage - a.ratingAverage,
  );
}

async function notifyCustomer(scheduler, request, key, title, body) {
  await scheduler.enqueueNotification({
    dedupeKey: `${key}-${request._id}-r${request.dispatch.round}`,
    userId: request.customer,
    type: 'emergency',
    priority: 'high',
    title,
    body,
    entity: { kind: 'EmergencyRequest', id: String(request._id) },
  });
}

// Ends the search (no worker / deadline passed) and frees the customer to try again.
export async function finalize(requestId, status, scheduler) {
  const request = await EmergencyRequest.findOneAndUpdate(
    { _id: requestId, status: S.SEARCHING },
    { $set: { status }, $unset: { activeKey: 1 } },
    { returnDocument: 'after' },
  );
  if (!request) return { skipped: 'not_searching' };
  await notifyCustomer(
    scheduler,
    request,
    'nofind',
    'No worker is available right now',
    'We could not find an available worker for your emergency. Please try again or book a regular service.',
  );
  logger.info({ requestId: String(requestId), status }, 'Emergency search ended');
  return { finalized: status };
}

async function scheduleNext({ requestId, round, attempt }, scheduler, delayMs) {
  if (attempt >= env.EMERGENCY_MAX_ATTEMPTS)
    return finalize(requestId, S.NO_WORKER_FOUND, scheduler);
  await scheduler.enqueueDispatch({ requestId, round, attempt: attempt + 1, delayMs });
  return { next: attempt + 1 };
}

export const nextAttempt = scheduleNext;

// One dispatch round: pick the best workers, record them as notified, and notify them.
export async function processDispatch({ requestId, round, attempt }, { scheduler }) {
  const request = await EmergencyRequest.findById(requestId);
  if (!request || request.status !== S.SEARCHING) return { skipped: 'not_searching' };
  if (request.dispatch.round !== round || request.dispatch.attempts !== attempt - 1)
    return { skipped: 'stale' };
  if (new Date() >= request.searchDeadlineAt) return finalize(requestId, S.EXPIRED, scheduler);

  const radiusKm = radiusFor(attempt);
  const rows = await findCandidates(request, {
    radiusKm,
    excludeUserIds: request.candidates.map((c) => c.worker),
  });
  const wave = rankCandidates(rows, request.address.area).slice(0, env.EMERGENCY_WAVE_SIZE);
  const now = new Date();

  // Claim this attempt. Only one of several racing/duplicate jobs can pass this condition.
  const claimed = await EmergencyRequest.findOneAndUpdate(
    {
      _id: requestId,
      status: S.SEARCHING,
      'dispatch.round': round,
      'dispatch.attempts': attempt - 1,
    },
    {
      $set: {
        'dispatch.attempts': attempt,
        'dispatch.currentRadiusKm': radiusKm,
        'dispatch.lastDispatchedAt': now,
      },
      $push: {
        candidates: {
          $each: wave.map((c) => ({
            worker: c.user,
            distanceKm: round1(c.distanceMeters / 1000),
            notifiedAt: now,
            response: R.PENDING,
            wave: attempt,
          })),
        },
      },
    },
    { returnDocument: 'after' },
  );
  if (!claimed) return { skipped: 'raced' };

  if (wave.length === 0)
    return scheduleNext(
      { requestId, round, attempt },
      scheduler,
      env.EMERGENCY_RETRY_DELAY_SECONDS * 1000,
    );

  const place = request.address.area;
  await Promise.all(
    wave.map((c) =>
      scheduler.enqueueNotification({
        dedupeKey: `offer-${requestId}-r${round}-a${attempt}-${c.user}`,
        userId: c.user,
        type: 'emergency',
        priority: 'high',
        title: 'Emergency request nearby',
        body: `${place}, ${round1(c.distanceMeters / 1000)} km away. Please respond within ${env.EMERGENCY_WORKER_TIMEOUT_SECONDS} seconds.`,
        entity: { kind: 'EmergencyRequest', id: String(requestId) },
      }),
    ),
  );
  await scheduler.enqueueTimeout({
    requestId,
    round,
    attempt,
    delayMs: env.EMERGENCY_WORKER_TIMEOUT_SECONDS * 1000,
  });
  return { notified: wave.length };
}

// Workers who did not answer in time are marked "timeout"; then the next round starts.
export async function processTimeout({ requestId, round, attempt }, { scheduler }) {
  await EmergencyRequest.updateOne(
    { _id: requestId, status: S.SEARCHING, 'dispatch.round': round },
    { $set: { 'candidates.$[c].response': R.TIMEOUT, 'candidates.$[c].respondedAt': new Date() } },
    { arrayFilters: [{ 'c.wave': attempt, 'c.response': R.PENDING }] },
  );
  const request = await EmergencyRequest.findById(requestId);
  if (!request || request.status !== S.SEARCHING) return { skipped: 'not_searching' };
  if (request.dispatch.round !== round || request.dispatch.attempts !== attempt)
    return { skipped: 'stale' };
  if (request.candidates.some((c) => c.response === R.PENDING)) return { waiting: true };
  return scheduleNext(
    { requestId, round, attempt },
    scheduler,
    env.EMERGENCY_RETRY_DELAY_SECONDS * 1000,
  );
}

export async function processNotify(data, { createNotification }) {
  await createNotification({
    userId: data.userId,
    type: data.type,
    title: data.title,
    body: data.body,
    entity: data.entity,
    priority: data.priority,
  });
}

// Safety net that does not depend on any single job surviving (Redis restart, lost job, crashed worker):
// ends overdue searches, expires unanswered offers, and restarts searches that stalled.
export async function processSweep({ scheduler }) {
  const now = Date.now();
  const stalled = await EmergencyRequest.find({ status: S.SEARCHING }).limit(100);
  const result = { expired: 0, timedOut: 0, restarted: 0 };

  for (const request of stalled) {
    const { round, attempts, lastDispatchedAt } = request.dispatch;
    const requestId = request._id;
    if (now >= request.searchDeadlineAt.getTime()) {
      await finalize(requestId, S.EXPIRED, scheduler);
      result.expired += 1;
      continue;
    }
    const limit = now - (request.dispatch.workerTimeoutSeconds * 1000 + SWEEP_GRACE_MS);
    const overdue = request.candidates.find(
      (c) => c.response === R.PENDING && c.notifiedAt.getTime() < limit,
    );
    if (overdue) {
      await processTimeout({ requestId, round, attempt: overdue.wave }, { scheduler });
      result.timedOut += 1;
      continue;
    }
    const hasPending = request.candidates.some((c) => c.response === R.PENDING);
    const idleSince = (lastDispatchedAt ?? request.createdAt).getTime();
    if (!hasPending && now - idleSince > env.EMERGENCY_RETRY_DELAY_SECONDS * 1000 + 60_000) {
      await scheduleNext({ requestId, round, attempt: Math.max(attempts, 0) }, scheduler, 0);
      result.restarted += 1;
    }
  }
  return result;
}

// Called when a dispatch job has failed all its retries: never leave a customer waiting forever.
export const failDispatch = (requestId, scheduler) =>
  finalize(requestId, S.NO_WORKER_FOUND, scheduler);
