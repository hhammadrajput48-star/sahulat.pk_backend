import mongoose from 'mongoose';
import {
  APPEAL_STATUS,
  BOOKING_STATUS,
  COMPLAINT_ACTION,
  COMPLAINT_CATEGORY,
  COMPLAINT_OUTCOME,
  COMPLAINT_STATUS as CS,
} from '../../config/enums.js';
import { ROLES } from '../../config/constants.js';
import { logger } from '../../config/logger.js';
import { Booking, Complaint, Refund } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { adminHas } from '../../utils/permissions.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { DOCUMENT_MIMES, processUpload, removeStored } from '../files/files.service.js';
import { createNotification } from '../notifications/notifications.service.js';

const DAY = 24 * 60 * 60 * 1000;
export const RESPONSE_HOURS = 72; // the worker's time to answer
export const COMPLAINT_WINDOW_DAYS = 30; // how long after completion a customer can complain
export const APPEAL_WINDOW_DAYS = 14; // how long after a decision a worker can appeal
const MAX_EVIDENCE = 10;

const notFound = () => AppError.notFound('Complaint not found');

async function notify(userId, title, body, complaintId, priority = 'normal') {
  try {
    await createNotification({
      userId,
      type: 'complaint',
      title,
      body,
      priority,
      entity: { kind: 'complaint', id: complaintId },
    });
  } catch (err) {
    logger.warn({ err }, 'Complaint notification failed');
  }
}

// ---- customer ------------------------------------------------------------------------------------

export async function createComplaint(customerId, { bookingId, category, description }) {
  const booking = await Booking.findOne({ _id: bookingId, customer: customerId });
  if (!booking) throw AppError.notFound('Booking not found');
  if (
    !booking.worker ||
    [BOOKING_STATUS.OPEN, BOOKING_STATUS.CANCELLED, BOOKING_STATUS.EXPIRED].includes(booking.status)
  ) {
    throw AppError.conflict('A complaint needs a booking that had a worker assigned', {
      code: 'BOOKING_NOT_ELIGIBLE',
    });
  }
  if (
    booking.completedAt &&
    Date.now() - booking.completedAt.getTime() > COMPLAINT_WINDOW_DAYS * DAY
  ) {
    throw AppError.conflict(`Complaints must be filed within ${COMPLAINT_WINDOW_DAYS} days`, {
      code: 'COMPLAINT_WINDOW_CLOSED',
    });
  }
  let complaint;
  try {
    complaint = await Complaint.create({
      customer: customerId,
      worker: booking.worker,
      booking: booking._id,
      category,
      description,
      status: CS.AWAITING_WORKER_RESPONSE,
      responseDueAt: new Date(Date.now() + RESPONSE_HOURS * 60 * 60 * 1000),
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw AppError.conflict('You already filed a complaint for this booking', {
        code: 'ALREADY_FILED',
      });
    }
    throw err;
  }
  await notify(
    booking.worker,
    'A complaint was filed about a job',
    `You have ${RESPONSE_HOURS} hours to respond. Nothing is deducted because of a complaint.`,
    complaint._id,
    'high',
  );
  return complaint;
}

export async function listMine(user, { page, limit, status }) {
  const side = user.role === ROLES.WORKER ? 'worker' : 'customer';
  const filter = { [side]: user.id, ...(status ? { status } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Complaint.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Complaint.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// Only the customer and the worker involved can open it; everybody else gets "not found".
export async function getMine(user, id) {
  const side = user.role === ROLES.WORKER ? 'worker' : 'customer';
  const complaint = await Complaint.findOne({ _id: id, [side]: user.id });
  if (!complaint) throw notFound();
  return complaint;
}

// Evidence photos/documents. customer: before a decision; worker: only while the response is open.
export async function addEvidence(user, id, upload) {
  const isWorker = user.role === ROLES.WORKER;
  const complaint = await getMine(user, id);
  const allowedStatuses = isWorker
    ? [CS.AWAITING_WORKER_RESPONSE]
    : [CS.AWAITING_WORKER_RESPONSE, CS.UNDER_INVESTIGATION];
  if (!allowedStatuses.includes(complaint.status)) {
    throw AppError.conflict('Evidence can no longer be added to this complaint', {
      code: 'EVIDENCE_CLOSED',
    });
  }
  const field = isWorker ? 'workerResponse.evidence' : 'evidence';
  const file = await processUpload(upload, { folder: `complaints/${id}`, allowed: DOCUMENT_MIMES });
  const updated = await Complaint.findOneAndUpdate(
    {
      _id: id,
      status: mongoose.trusted({ $in: allowedStatuses }),
      [`${field}.${MAX_EVIDENCE - 1}`]: mongoose.trusted({ $exists: false }),
    },
    { $push: { [field]: file } },
    { returnDocument: 'after' },
  );
  if (!updated) {
    await removeStored(file);
    throw AppError.conflict('Too many files, or the complaint changed', {
      code: 'EVIDENCE_REJECTED',
    });
  }
  return updated;
}

// ---- worker --------------------------------------------------------------------------------------

export async function respond(workerId, id, message) {
  const complaint = await Complaint.findOneAndUpdate(
    {
      _id: id,
      worker: workerId,
      status: CS.AWAITING_WORKER_RESPONSE,
      'workerResponse.respondedAt': mongoose.trusted({ $exists: false }),
    },
    { $set: { 'workerResponse.message': message, 'workerResponse.respondedAt': new Date() } },
    { returnDocument: 'after' },
  );
  if (!complaint) {
    if (!(await Complaint.exists({ _id: id, worker: workerId }))) throw notFound();
    throw AppError.conflict('You cannot respond to this complaint (already answered or closed)', {
      code: 'CANNOT_RESPOND',
    });
  }
  await notify(
    complaint.customer,
    'The worker responded to your complaint',
    'An admin will now review both sides.',
    complaint._id,
  );
  return complaint;
}

export async function appeal(workerId, id, message) {
  const complaint = await Complaint.findOne({ _id: id, worker: workerId });
  if (!complaint) throw notFound();
  const d = complaint.decision;
  const appealable =
    complaint.status === CS.RESOLVED &&
    [COMPLAINT_OUTCOME.UPHELD, COMPLAINT_OUTCOME.PARTIALLY_UPHELD].includes(d?.outcome) &&
    !complaint.appeal?.status;
  if (!appealable) {
    throw AppError.conflict('This decision cannot be appealed', { code: 'CANNOT_APPEAL' });
  }
  if (Date.now() - d.decidedAt.getTime() > APPEAL_WINDOW_DAYS * DAY) {
    throw AppError.conflict(
      `Appeals must be filed within ${APPEAL_WINDOW_DAYS} days of the decision`,
      {
        code: 'APPEAL_WINDOW_CLOSED',
      },
    );
  }
  const updated = await Complaint.findOneAndUpdate(
    {
      _id: id,
      worker: workerId,
      status: CS.RESOLVED,
      'appeal.status': mongoose.trusted({ $exists: false }),
    },
    {
      $set: {
        status: CS.APPEALED,
        appeal: { message, filedAt: new Date(), status: APPEAL_STATUS.PENDING },
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated)
    throw AppError.conflict('This decision cannot be appealed', { code: 'CANNOT_APPEAL' });
  return updated;
}

// ---- admin ---------------------------------------------------------------------------------------

const withNotes = (q) => q.select('+investigation.notes');

export async function adminList(
  { page, limit, status, category, workerId, assignedToMe, overdue },
  adminId,
) {
  const filter = {
    ...(status ? { status } : {}),
    ...(category ? { category } : {}),
    ...(workerId ? { worker: workerId } : {}),
    ...(assignedToMe ? { 'investigation.assignedAdmin': adminId } : {}),
    ...(overdue
      ? {
          status: CS.AWAITING_WORKER_RESPONSE,
          responseDueAt: mongoose.trusted({ $lt: new Date() }),
        }
      : {}),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Complaint.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit),
    Complaint.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function adminGet(id) {
  const complaint = await withNotes(Complaint.findById(id));
  if (!complaint) throw notFound();
  return complaint;
}

// An admin takes the case. Normally after the worker answered or the time ran out; safety complaints can
// be taken immediately.
export async function start(adminId, id) {
  const c = await Complaint.findById(id);
  if (!c) throw notFound();
  const ready =
    c.workerResponse?.respondedAt ||
    (c.responseDueAt && c.responseDueAt.getTime() < Date.now()) ||
    c.category === COMPLAINT_CATEGORY.SAFETY;
  if (c.status !== CS.AWAITING_WORKER_RESPONSE || !ready) {
    throw AppError.conflict(
      'The worker still has time to respond, or the case is already started',
      {
        code: 'CANNOT_START',
      },
    );
  }
  const updated = await withNotes(
    Complaint.findOneAndUpdate(
      { _id: id, status: CS.AWAITING_WORKER_RESPONSE },
      {
        $set: {
          status: CS.UNDER_INVESTIGATION,
          'investigation.assignedAdmin': adminId,
          'investigation.startedAt': new Date(),
        },
      },
      { returnDocument: 'after' },
    ),
  );
  if (!updated) throw AppError.conflict('The case was already started', { code: 'CANNOT_START' });
  return updated;
}

// Only the admin who took the case (or a super admin) works on it.
async function ownCase(admin, id) {
  const c = await Complaint.findById(id);
  if (!c) throw notFound();
  const mine = String(c.investigation?.assignedAdmin) === String(admin.id);
  if (c.status !== CS.UNDER_INVESTIGATION || (!mine && !adminHas(admin, ADMIN_PERMISSION.SUPER))) {
    throw AppError.conflict('This case is not under your investigation', { code: 'NOT_YOUR_CASE' });
  }
  return c;
}

export async function saveNotes(admin, id, notes) {
  await ownCase(admin, id);
  return withNotes(
    Complaint.findOneAndUpdate(
      { _id: id },
      { $set: { 'investigation.notes': notes } },
      { returnDocument: 'after' },
    ),
  );
}

// Records the decision. Nothing here moves money or changes the worker's account by itself: a "refund" can only
// point at a refund that already went through the normal refund approval, and suspensions/restrictions are
// applied separately by an admin with the users permission (and are audited there).
export async function decide(admin, id, input) {
  const c = await ownCase(admin, id);
  let refund;
  if (input.refundId) {
    refund = await Refund.findOne({ _id: input.refundId, booking: c.booking });
    if (!refund) {
      throw AppError.unprocessable('Validation failed', [
        { field: 'body.refundId', message: 'Refund not found for this booking' },
      ]);
    }
  }
  const updated = await withNotes(
    Complaint.findOneAndUpdate(
      { _id: id, status: CS.UNDER_INVESTIGATION },
      {
        $set: {
          status: CS.RESOLVED,
          decision: {
            outcome: input.outcome,
            reason: input.reason,
            actionTaken: input.actionTaken ?? COMPLAINT_ACTION.NONE,
            ...(input.policyReference ? { policyReference: input.policyReference } : {}),
            ...(refund ? { refund: refund._id } : {}),
            decidedBy: admin.id,
            decidedAt: new Date(),
          },
        },
      },
      { returnDocument: 'after', runValidators: true },
    ),
  );
  if (!updated)
    throw AppError.conflict('The case changed, please reload', { code: 'CASE_CHANGED' });
  const body = 'An admin has recorded a decision. Open the complaint to read it.';
  await Promise.all([
    notify(c.customer, 'Decision on your complaint', body, c._id),
    notify(
      c.worker,
      'Decision on a complaint about you',
      `${body} You may appeal within ${APPEAL_WINDOW_DAYS} days.`,
      c._id,
      'high',
    ),
  ]);
  return updated;
}

// A different admin must review the appeal, so nobody reviews their own decision.
export async function decideAppeal(admin, id, { status, reason }) {
  const c = await Complaint.findById(id);
  if (!c) throw notFound();
  if (c.status !== CS.APPEALED || c.appeal?.status !== APPEAL_STATUS.PENDING) {
    throw AppError.conflict('There is no pending appeal on this complaint', {
      code: 'NO_PENDING_APPEAL',
    });
  }
  if (String(c.decision?.decidedBy) === String(admin.id)) {
    throw AppError.forbidden('The appeal must be reviewed by a different admin', {
      code: 'SAME_ADMIN',
    });
  }
  const updated = await withNotes(
    Complaint.findOneAndUpdate(
      { _id: id, status: CS.APPEALED },
      {
        $set: {
          status: CS.CLOSED,
          'appeal.status': status,
          'appeal.reason': reason,
          'appeal.decidedBy': admin.id,
          'appeal.decidedAt': new Date(),
        },
      },
      { returnDocument: 'after' },
    ),
  );
  if (!updated)
    throw AppError.conflict('The appeal was already decided', { code: 'NO_PENDING_APPEAL' });
  await notify(
    c.worker,
    'Your appeal was decided',
    'Open the complaint to read the result.',
    c._id,
  );
  return updated;
}
