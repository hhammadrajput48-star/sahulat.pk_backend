import mongoose from 'mongoose';
import { PROJECT_STATUS as PS, TASK_STATUS as TS } from '../../config/enums.js';
import { Project, ProjectTask } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { findProjectFor, isActiveParticipant, isOwner } from '../projects/projects.access.js';

export const MAX_TASKS_PER_PROJECT = 300;
const OPEN_PROJECT = [PS.OPEN, PS.IN_PROGRESS, PS.ON_HOLD];
// A worker can move their own task through these; only the customer can mark done or cancelled.
const WORKER_STATUSES = new Set([TS.TODO, TS.IN_PROGRESS, TS.BLOCKED, TS.REVIEW]);

// Progress = weight of finished tasks / weight of all tasks that still count (cancelled ones do not).
export function computeProgress(rows) {
  let done = 0;
  let total = 0;
  for (const { status, weight } of rows) {
    if (status === TS.CANCELLED) continue;
    total += weight;
    if (status === TS.DONE) done += weight;
  }
  return total === 0 ? 0 : Math.floor((done * 100) / total);
}

async function refreshProgress(projectId) {
  const rows = await ProjectTask.find({ project: projectId }).select('status weight');
  await Project.updateOne(
    { _id: projectId, status: mongoose.trusted({ $in: OPEN_PROJECT }) },
    { $set: { progressPercent: computeProgress(rows) } },
  );
}

const assertOpen = (project) => {
  if (!OPEN_PROJECT.includes(project.status)) {
    throw AppError.conflict(
      'Tasks can only be changed while the project is open, running or on hold',
      { code: 'INVALID_STATE' },
    );
  }
};

function assertAssignable(project, userId) {
  if (userId && !isOwner(project, userId) && !isActiveParticipant(project, userId)) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.assignedTo', message: 'Must be the customer or a worker in this project' },
    ]);
  }
}

async function taskFor(user, taskId) {
  const task = await ProjectTask.findById(taskId);
  if (!task) throw AppError.notFound('Task not found');
  const { project, owner } = await findProjectFor(user.id, task.project);
  return { task, project, owner };
}

export async function createTask(user, { projectId, ...fields }) {
  const { project, owner } = await findProjectFor(user.id, projectId);
  assertOpen(project);
  // Workers may only create tasks for themselves or leave them unassigned; the customer can assign anyone.
  if (!owner && fields.assignedTo && String(fields.assignedTo) !== user.id) {
    throw AppError.forbidden('You can only assign tasks to yourself');
  }
  assertAssignable(project, fields.assignedTo);
  if ((await ProjectTask.countDocuments({ project: projectId })) >= MAX_TASKS_PER_PROJECT) {
    throw AppError.conflict('This project has too many tasks', { code: 'TOO_MANY_TASKS' });
  }
  const order = (await ProjectTask.countDocuments({ project: projectId })) + 1;
  const task = await ProjectTask.create({
    ...fields,
    project: projectId,
    createdBy: user.id,
    order,
  });
  await refreshProgress(projectId);
  return task;
}

export async function listTasks(user, { projectId, status, assignedTo, page, limit }) {
  await findProjectFor(user.id, projectId);
  const filter = {
    project: projectId,
    ...(status ? { status } : {}),
    ...(assignedTo ? { assignedTo } : {}),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    ProjectTask.find(filter).sort({ order: 1, _id: 1 }).skip(skip).limit(limit),
    ProjectTask.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getTask(user, id) {
  return (await taskFor(user, id)).task;
}

export async function updateTask(user, id, patch) {
  const { task, project, owner } = await taskFor(user, id);
  assertOpen(project);
  const set = { ...patch };
  const unset = {};

  if (!owner) {
    // A worker may only change the status of a task assigned to them.
    const onlyStatus = Object.keys(patch).every((k) => k === 'status');
    if (String(task.assignedTo) !== user.id || !onlyStatus) {
      throw AppError.forbidden('You can only update the status of tasks assigned to you');
    }
    if (!WORKER_STATUSES.has(patch.status)) {
      throw AppError.forbidden('Only the customer can mark a task done or cancelled');
    }
  } else if (patch.assignedTo !== undefined) {
    assertAssignable(project, patch.assignedTo);
  }
  if (patch.assignedTo === null) {
    delete set.assignedTo;
    unset.assignedTo = 1;
  }
  if (patch.deadline === null) {
    delete set.deadline;
    unset.deadline = 1;
  }
  if (patch.status === TS.DONE) set.completedAt = new Date();
  else if (patch.status) unset.completedAt = 1;

  const update = {
    ...(Object.keys(set).length ? { $set: set } : {}),
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  };
  const updated = await ProjectTask.findOneAndUpdate({ _id: id }, update, {
    returnDocument: 'after',
    runValidators: true,
  });
  if (patch.status || patch.weight) await refreshProgress(task.project);
  return updated;
}
