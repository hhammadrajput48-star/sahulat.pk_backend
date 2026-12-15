import mongoose from 'mongoose';
import {
  MILESTONE_STATUS as MS,
  PARTICIPANT_STATUS as PST,
  PAYMENT_ORDER_STATUS,
  PROJECT_STATUS as S,
  TASK_STATUS,
} from '../../config/enums.js';
import { ROLES, USER_STATUS } from '../../config/constants.js';
import { logger } from '../../config/logger.js';
import {
  Address,
  Category,
  PaymentOrder,
  Project,
  ProjectMilestone,
  ProjectTask,
  User,
  WorkerProfile,
} from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';
import { findProjectFor } from './projects.access.js';

export const MAX_ACTIVE_PROJECTS = 20;
export const MAX_PARTICIPANTS = 50;
const LIVE = [S.DRAFT, S.OPEN, S.IN_PROGRESS, S.ON_HOLD, S.DISPUTED];
const EDITABLE = [S.DRAFT, S.OPEN, S.IN_PROGRESS, S.ON_HOLD];
const WORKABLE = [S.OPEN, S.IN_PROGRESS, S.ON_HOLD];
const POPULATE = [
  { path: 'customer', select: 'fullName' },
  { path: 'participants.user', select: 'fullName' },
];
const invalidState = () =>
  AppError.conflict('This project cannot be changed from its current state', {
    code: 'INVALID_STATE',
  });

// One $push per update: Mongo accepts only one "$push" key, so callers that also push something else
// must use activityEntry() inside their own $push.
const activityEntry = (action, by, note) => ({
  $each: [{ action, by, note, at: new Date() }],
  $slice: -200,
});
const activity = (action, by, note) => ({
  $push: { activity: { $each: [{ action, by, note, at: new Date() }], $slice: -200 } },
});

async function notify(userId, title, body, projectId) {
  try {
    await createNotification({
      userId,
      type: 'project',
      title,
      body,
      entity: { kind: 'project', id: projectId },
    });
  } catch (err) {
    logger.warn({ err }, 'Project notification failed');
  }
}

export const loadFull = (id) => Project.findById(id).populate(POPULATE);

// ---- create / read -------------------------------------------------------------------------------

export async function createProject(customerId, input) {
  const { addressId, ...fields } = input;
  const address = await Address.findOne({ _id: addressId, user: customerId, deletedAt: null });
  if (!address) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.addressId', message: 'Address not found' },
    ]);
  }
  if (
    (await Project.countDocuments({
      customer: customerId,
      status: mongoose.trusted({ $in: LIVE }),
    })) >= MAX_ACTIVE_PROJECTS
  ) {
    throw AppError.conflict('You have too many active projects', { code: 'TOO_MANY_PROJECTS' });
  }
  const a = address.toObject();
  const project = await Project.create({
    ...fields,
    customer: customerId,
    location: {
      line1: a.line1,
      line2: a.line2,
      area: a.area,
      city: a.city,
      postalCode: a.postalCode,
      ...(a.location ? { location: a.location } : {}),
    },
    activity: [{ action: 'project.created', by: customerId }],
  });
  return loadFull(project._id);
}

export async function listProjects(user, { page, limit, status }) {
  const mine =
    user.role === ROLES.WORKER
      ? { participants: mongoose.trusted({ $elemMatch: { user: user.id, status: PST.ACTIVE } }) }
      : { customer: user.id };
  const filter = { ...mine, ...(status ? { status } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Project.find(filter)
      .select('-activity -disputes')
      .populate(POPULATE)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Project.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getProject(userId, id) {
  await findProjectFor(userId, id);
  return loadFull(id);
}

// ---- edit & lifecycle (customer only) ------------------------------------------------------------

export async function updateProject(customerId, id, patch) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  const current = await Project.findById(id);
  const startDate = patch.startDate ?? current.startDate;
  const targetEndDate = patch.targetEndDate ?? current.targetEndDate;
  if (startDate && targetEndDate && targetEndDate < startDate) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.targetEndDate', message: 'Cannot be before the start date' },
    ]);
  }
  const updated = await Project.findOneAndUpdate(
    { _id: id, customer: customerId, status: mongoose.trusted({ $in: EDITABLE }) },
    { $set: patch, ...activity('project.updated', customerId, Object.keys(patch).join(', ')) },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) throw invalidState();
  return loadFull(id);
}

async function transition(customerId, id, { from, to, set = {}, action, note, extraFilter = {} }) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  const updated = await Project.findOneAndUpdate(
    { _id: id, customer: customerId, status: mongoose.trusted({ $in: from }), ...extraFilter },
    { $set: { status: to, ...set }, ...activity(action, customerId, note) },
    { returnDocument: 'after' },
  );
  if (!updated) throw invalidState();
  return updated;
}

export async function publishProject(customerId, id) {
  await transition(customerId, id, { from: [S.DRAFT], to: S.OPEN, action: 'project.published' });
  return loadFull(id);
}

export async function startProject(customerId, id) {
  const { project } = await findProjectFor(customerId, id, { ownerOnly: true });
  if (!project.participants.some((p) => p.status === PST.ACTIVE)) {
    throw AppError.conflict('Add at least one worker before starting the project', {
      code: 'NO_PARTICIPANTS',
    });
  }
  await transition(customerId, id, {
    from: [S.OPEN],
    to: S.IN_PROGRESS,
    action: 'project.started',
    set: project.startDate ? {} : { startDate: new Date() },
  });
  return loadFull(id);
}

export async function holdProject(customerId, id, reason) {
  await transition(customerId, id, {
    from: [S.IN_PROGRESS],
    to: S.ON_HOLD,
    action: 'project.on_hold',
    note: reason,
  });
  return loadFull(id);
}

export async function resumeProject(customerId, id) {
  await transition(customerId, id, {
    from: [S.ON_HOLD],
    to: S.IN_PROGRESS,
    action: 'project.resumed',
  });
  return loadFull(id);
}

// Money the platform still holds for this project (paid milestones that were not refunded).
async function holdsCustomerMoney(projectId) {
  const funded = await ProjectMilestone.find({
    project: projectId,
    paymentOrder: mongoose.trusted({ $exists: true }),
    status: mongoose.trusted({ $ne: MS.PAID }),
  }).select('paymentOrder');
  if (funded.length === 0) return false;
  return Boolean(
    await PaymentOrder.exists({
      _id: mongoose.trusted({ $in: funded.map((m) => m.paymentOrder) }),
      status: PAYMENT_ORDER_STATUS.PAID,
    }),
  );
}

export async function cancelProject(customerId, id, reason) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  if (await holdsCustomerMoney(id)) {
    throw AppError.conflict(
      'A milestone is already paid for. Open a dispute or ask for a refund before cancelling.',
      { code: 'MILESTONES_FUNDED' },
    );
  }
  await transition(customerId, id, {
    from: [S.DRAFT, S.OPEN, S.IN_PROGRESS, S.ON_HOLD],
    to: S.CANCELLED,
    set: { cancelledAt: new Date() },
    action: 'project.cancelled',
    note: reason,
  });
  return loadFull(id);
}

// Only when every task is finished (done or cancelled).
export async function completeProject(customerId, id) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  const unfinished = await ProjectTask.countDocuments({
    project: id,
    status: mongoose.trusted({ $nin: [TASK_STATUS.DONE, TASK_STATUS.CANCELLED] }),
  });
  if (unfinished > 0) {
    throw AppError.conflict(`${unfinished} task(s) are not finished yet`, {
      code: 'TASKS_UNFINISHED',
    });
  }
  const unpaid = await ProjectMilestone.countDocuments({
    project: id,
    status: mongoose.trusted({ $ne: MS.PAID }),
  });
  if (unpaid > 0) {
    throw AppError.conflict(`${unpaid} milestone(s) are not paid out yet`, {
      code: 'MILESTONES_UNFINISHED',
    });
  }
  await transition(customerId, id, {
    from: [S.IN_PROGRESS],
    to: S.COMPLETED,
    set: { completedAt: new Date(), progressPercent: 100 },
    action: 'project.completed',
  });
  return loadFull(id);
}

// ---- participants --------------------------------------------------------------------------------

export async function addParticipant(customerId, id, { workerId, categoryId }) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  if (String(workerId) === String(customerId)) throw invalidWorker();
  const worker = await User.findOne({
    _id: workerId,
    role: ROLES.WORKER,
    status: USER_STATUS.ACTIVE,
  });
  const profile =
    worker && (await WorkerProfile.findOne({ user: workerId, isListed: true, deletedAt: null }));
  if (!profile) throw invalidWorker();
  if (categoryId && !(await Category.exists({ _id: categoryId, isActive: true }))) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.categoryId', message: 'Category not found' },
    ]);
  }
  const base = { _id: id, customer: customerId, status: mongoose.trusted({ $in: WORKABLE }) };

  // A worker who was removed earlier can be added back.
  const reactivated = await Project.findOneAndUpdate(
    {
      ...base,
      participants: mongoose.trusted({ $elemMatch: { user: workerId, status: PST.REMOVED } }),
    },
    {
      $set: { 'participants.$.status': PST.ACTIVE },
      ...activity('participant.added', customerId, String(workerId)),
    },
  );
  if (!reactivated) {
    const added = await Project.findOneAndUpdate(
      {
        ...base,
        'participants.user': mongoose.trusted({ $ne: workerId }),
        [`participants.${MAX_PARTICIPANTS - 1}`]: mongoose.trusted({ $exists: false }),
      },
      {
        $push: {
          participants: {
            user: workerId,
            ...(categoryId ? { category: categoryId } : {}),
            addedBy: customerId,
          },
          activity: activityEntry('participant.added', customerId, String(workerId)),
        },
      },
    );
    if (!added) {
      throw AppError.conflict(
        'This worker is already in the project, or the project cannot take new workers',
        {
          code: 'CANNOT_ADD_PARTICIPANT',
        },
      );
    }
  }
  await notify(workerId, 'Added to a project', 'A customer added you to a project.', id);
  return loadFull(id);
}

export async function removeParticipant(customerId, id, userId) {
  await findProjectFor(customerId, id, { ownerOnly: true });
  // A worker with work in progress, or with paid-for milestones that are not settled, cannot just be removed.
  const blocking = await ProjectMilestone.exists({
    project: id,
    payee: userId,
    $or: [
      { status: mongoose.trusted({ $in: [MS.IN_PROGRESS, MS.SUBMITTED, MS.APPROVED] }) },
      {
        status: mongoose.trusted({ $ne: MS.PAID }),
        paymentOrder: mongoose.trusted({ $exists: true }),
      },
    ],
  });
  if (blocking) {
    throw AppError.conflict(
      'This worker has milestones in progress or paid for. Open a dispute instead.',
      {
        code: 'PAYEE_HAS_MILESTONES',
      },
    );
  }
  await withTransaction(async (session) => {
    const updated = await Project.findOneAndUpdate(
      {
        _id: id,
        customer: customerId,
        status: mongoose.trusted({ $in: EDITABLE }),
        participants: mongoose.trusted({ $elemMatch: { user: userId, status: PST.ACTIVE } }),
      },
      {
        $set: { 'participants.$.status': PST.REMOVED },
        ...activity('participant.removed', customerId, String(userId)),
      },
      { session },
    );
    if (!updated) throw AppError.notFound('Participant not found');
    await ProjectTask.updateMany(
      {
        project: id,
        assignedTo: userId,
        status: mongoose.trusted({ $nin: [TASK_STATUS.DONE, TASK_STATUS.CANCELLED] }),
      },
      { $unset: { assignedTo: 1 } },
      { session },
    );
  });
  await notify(userId, 'Removed from a project', 'You were removed from a project.', id);
  return loadFull(id);
}

const invalidWorker = () =>
  AppError.unprocessable('Validation failed', [
    { field: 'body.workerId', message: 'Worker not found or not available' },
  ]);

// ---- disputes ------------------------------------------------------------------------------------

// The customer or any active participant can open a dispute while the project is running. Money and
// work stay as they are until an admin decides.
export async function openDispute(userId, id, reason) {
  const { project } = await findProjectFor(userId, id);
  if (project.disputes.some((d) => !d.resolvedAt)) {
    throw AppError.conflict('A dispute is already open for this project', { code: 'DISPUTE_OPEN' });
  }
  const updated = await Project.findOneAndUpdate(
    { _id: id, status: mongoose.trusted({ $in: [S.IN_PROGRESS, S.ON_HOLD] }) },
    {
      $set: { status: S.DISPUTED },
      $push: {
        disputes: { openedBy: userId, reason },
        activity: activityEntry('project.disputed', userId, reason),
      },
    },
  );
  if (!updated) throw invalidState();
  const others = [
    updated.customer,
    ...updated.participants.filter((p) => p.status === PST.ACTIVE).map((p) => p.user),
  ];
  await Promise.all(
    others
      .filter((u) => String(u) !== String(userId))
      .map((u) =>
        notify(
          u,
          'Project dispute opened',
          'A dispute was opened on your project. An admin will review it.',
          id,
        ),
      ),
  );
  return loadFull(id);
}

export async function adminResolveDispute(adminId, id, disputeId, { resolution, action }) {
  const project = await Project.findOneAndUpdate(
    {
      _id: id,
      status: S.DISPUTED,
      disputes: mongoose.trusted({
        $elemMatch: { _id: disputeId, resolvedAt: { $exists: false } },
      }),
    },
    {
      $set: {
        status: action === 'resume' ? S.IN_PROGRESS : S.CANCELLED,
        ...(action === 'cancel' ? { cancelledAt: new Date() } : {}),
        'disputes.$.resolvedBy': adminId,
        'disputes.$.resolvedAt': new Date(),
        'disputes.$.resolution': resolution,
      },
      ...activity('project.dispute_resolved', adminId, `${action}: ${resolution}`),
    },
    { returnDocument: 'after' },
  );
  if (!project) {
    if (!(await Project.exists({ _id: id }))) throw AppError.notFound('Project not found');
    throw invalidState();
  }
  const people = [
    project.customer,
    ...project.participants.filter((p) => p.status === PST.ACTIVE).map((p) => p.user),
  ];
  await Promise.all(people.map((u) => notify(u, 'Project dispute resolved', resolution, id)));
  return loadFull(id);
}

export async function adminListProjects({ page, limit, status }) {
  const filter = status ? { status } : {};
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Project.find(filter)
      .select('-activity')
      .populate(POPULATE)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Project.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function adminGetProject(id) {
  const project = await loadFull(id);
  if (!project) throw AppError.notFound('Project not found');
  return project;
}
