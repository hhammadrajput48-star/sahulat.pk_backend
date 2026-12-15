import mongoose from 'mongoose';
import { MILESTONE_STATUS as MS, PROJECT_STATUS as PS } from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { ProjectMilestone } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';
import { notifyPayeePaid, settleMilestone } from '../payments/settlement.service.js';
import { findProjectFor, isActiveParticipant } from '../projects/projects.access.js';

export const MAX_MILESTONES = 30;
const RUNNING = [PS.OPEN, PS.IN_PROGRESS, PS.ON_HOLD];
const invalidState = () =>
  AppError.conflict('This milestone cannot be changed from its current state', {
    code: 'INVALID_STATE',
  });

async function notify(userId, title, body, milestoneId) {
  try {
    await createNotification({
      userId,
      type: 'project',
      title,
      body,
      entity: { kind: 'milestone', id: milestoneId },
    });
  } catch (err) {
    logger.warn({ err }, 'Milestone notification failed');
  }
}

async function milestoneFor(userId, id) {
  const milestone = await ProjectMilestone.findById(id);
  if (!milestone) throw AppError.notFound('Milestone not found');
  const { project, owner } = await findProjectFor(userId, milestone.project);
  return { milestone, project, owner };
}

function assertPayee(project, payeeId) {
  if (!isActiveParticipant(project, payeeId)) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.payeeId', message: 'Must be a worker in this project' },
    ]);
  }
}

// The planned milestones can never add up to more than the project budget (when one was set).
async function assertWithinBudget(project, extraPaisa, { excludeId } = {}) {
  if (!project.budgetPaisa) return;
  const [row] = await ProjectMilestone.aggregate([
    {
      $match: {
        project: project._id,
        ...(excludeId ? { _id: { $ne: new mongoose.Types.ObjectId(excludeId) } } : {}),
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
  ]);
  if ((row?.total ?? 0) + extraPaisa > project.budgetPaisa) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.amountPaisa', message: 'Milestones would exceed the project budget' },
    ]);
  }
}

// ---- customer ------------------------------------------------------------------------------------

export async function createMilestone(customerId, { projectId, payeeId, ...fields }) {
  const { project } = await findProjectFor(customerId, projectId, { ownerOnly: true });
  if (!RUNNING.includes(project.status)) {
    throw AppError.conflict(
      'Milestones can only be added while the project is open, running or on hold',
      { code: 'INVALID_STATE' },
    );
  }
  assertPayee(project, payeeId);
  if ((await ProjectMilestone.countDocuments({ project: projectId })) >= MAX_MILESTONES) {
    throw AppError.conflict('This project has too many milestones', {
      code: 'TOO_MANY_MILESTONES',
    });
  }
  await assertWithinBudget(project, fields.amountPaisa);
  // "order" is unique per project; if two requests race, the loser retries with the next number.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const last = await ProjectMilestone.findOne({ project: projectId })
      .sort({ order: -1 })
      .select('order');
    try {
      return await ProjectMilestone.create({
        ...fields,
        project: projectId,
        payee: payeeId,
        order: (last?.order ?? 0) + 1,
      });
    } catch (err) {
      if (err?.code !== 11000 || attempt === 2) throw err;
    }
  }
  return undefined;
}

export async function updateMilestone(customerId, id, patch) {
  const { milestone, project, owner } = await milestoneFor(customerId, id);
  if (!owner) throw AppError.notFound('Milestone not found');
  if (milestone.status !== MS.PENDING || milestone.paymentOrder) throw invalidState();
  const { payeeId, ...rest } = patch;
  if (payeeId) assertPayee(project, payeeId);
  if (patch.amountPaisa) await assertWithinBudget(project, patch.amountPaisa, { excludeId: id });
  const updated = await ProjectMilestone.findOneAndUpdate(
    { _id: id, status: MS.PENDING, paymentOrder: mongoose.trusted({ $exists: false }) },
    { $set: { ...rest, ...(payeeId ? { payee: payeeId } : {}) } },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) throw invalidState();
  return updated;
}

export async function approveMilestone(customerId, id) {
  const { milestone, owner } = await milestoneFor(customerId, id);
  if (!owner) throw AppError.notFound('Milestone not found');
  const { result, approved } = await withTransaction(async (session) => {
    const approvedDoc = await ProjectMilestone.findOneAndUpdate(
      { _id: id, status: MS.SUBMITTED },
      {
        $set: { status: MS.APPROVED, approvedAt: new Date(), approvedBy: customerId },
        $unset: { rejectionReason: 1 },
      },
      { returnDocument: 'after', session },
    );
    if (!approvedDoc) throw invalidState();
    // Pays the worker now if the customer already paid for this milestone; otherwise when the payment arrives.
    return { approved: approvedDoc, result: await settleMilestone(id, { session }) };
  });
  if (result.settled) await notifyPayeePaid(milestone.payee, id);
  else
    await notify(
      milestone.payee,
      'Milestone approved',
      'The customer approved your milestone. You are paid once the payment is received.',
      id,
    );
  return result.settled ? ProjectMilestone.findById(id) : approved;
}

export async function rejectMilestone(customerId, id, reason) {
  const { milestone, owner } = await milestoneFor(customerId, id);
  if (!owner) throw AppError.notFound('Milestone not found');
  const updated = await ProjectMilestone.findOneAndUpdate(
    { _id: id, status: MS.SUBMITTED },
    { $set: { status: MS.REJECTED, rejectionReason: reason } },
    { returnDocument: 'after' },
  );
  if (!updated) throw invalidState();
  await notify(milestone.payee, 'Milestone needs changes', reason, id);
  return updated;
}

// ---- worker (payee) ------------------------------------------------------------------------------

async function payeeStep(workerId, id, { from, to, set = {}, notifyTitle, notifyBody }) {
  const { milestone, project, owner } = await milestoneFor(workerId, id);
  if (owner || String(milestone.payee) !== String(workerId))
    throw AppError.notFound('Milestone not found');
  if (project.status !== PS.IN_PROGRESS) {
    throw AppError.conflict('The project must be running to work on milestones', {
      code: 'INVALID_STATE',
    });
  }
  const updated = await ProjectMilestone.findOneAndUpdate(
    { _id: id, payee: workerId, status: mongoose.trusted({ $in: from }) },
    { $set: { status: to, ...set } },
    { returnDocument: 'after' },
  );
  if (!updated) throw invalidState();
  if (notifyTitle) await notify(project.customer, notifyTitle, notifyBody, id);
  return updated;
}

export const startMilestone = (workerId, id) =>
  payeeStep(workerId, id, { from: [MS.PENDING, MS.REJECTED], to: MS.IN_PROGRESS });

export const submitMilestone = (workerId, id) =>
  payeeStep(workerId, id, {
    from: [MS.IN_PROGRESS],
    to: MS.SUBMITTED,
    set: { submittedAt: new Date() },
    notifyTitle: 'Milestone submitted',
    notifyBody: 'A worker submitted a milestone for your approval.',
  });

// ---- read ----------------------------------------------------------------------------------------

export async function listMilestones(user, { projectId, status, page, limit }) {
  await findProjectFor(user.id, projectId);
  const filter = { project: projectId, ...(status ? { status } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    ProjectMilestone.find(filter).sort({ order: 1 }).skip(skip).limit(limit),
    ProjectMilestone.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getMilestone(user, id) {
  return (await milestoneFor(user.id, id)).milestone;
}
