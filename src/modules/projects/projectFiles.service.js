import mongoose from 'mongoose';
import { PROJECT_FILE_KIND, PROJECT_STATUS as S } from '../../config/enums.js';
import { ProjectFile, ProjectMilestone, ProjectTask } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import {
  DOCUMENT_MIMES,
  IMAGE_MIMES,
  processUpload,
  removeStored,
} from '../files/files.service.js';
import { findProjectFor } from './projects.access.js';

export const MAX_PROJECT_FILES = 200;
// Evidence can still be added while a dispute is open; finished or cancelled projects are closed.
const OPEN_STATES = [S.DRAFT, S.OPEN, S.IN_PROGRESS, S.ON_HOLD, S.DISPUTED];

export async function addFile(
  userId,
  projectId,
  { kind, taskId, milestoneId, customerOnly },
  upload,
) {
  const { project, owner } = await findProjectFor(userId, projectId);
  if (!OPEN_STATES.includes(project.status)) {
    throw AppError.conflict('Files can no longer be added to this project', {
      code: 'UPLOAD_NOT_ALLOWED',
    });
  }
  if (customerOnly && !owner) {
    throw AppError.forbidden('Only the customer can mark a file as private to the customer');
  }
  if (taskId && !(await ProjectTask.exists({ _id: taskId, project: projectId }))) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.taskId', message: 'Task not found in this project' },
    ]);
  }
  if (milestoneId && !(await ProjectMilestone.exists({ _id: milestoneId, project: projectId }))) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'body.milestoneId', message: 'Milestone not found in this project' },
    ]);
  }
  if (
    (await ProjectFile.countDocuments({
      project: projectId,
      deletedAt: mongoose.trusted({ $exists: false }),
    })) >= MAX_PROJECT_FILES
  ) {
    throw AppError.conflict('This project has too many files', { code: 'TOO_MANY_FILES' });
  }
  const allowed = kind === PROJECT_FILE_KIND.PHOTO ? IMAGE_MIMES : DOCUMENT_MIMES;
  const file = await processUpload(upload, { folder: `projects/${projectId}`, allowed });
  try {
    return await ProjectFile.create({
      project: projectId,
      uploadedBy: userId,
      kind,
      file,
      ...(taskId ? { task: taskId } : {}),
      ...(milestoneId ? { milestone: milestoneId } : {}),
      customerOnly: Boolean(customerOnly),
    });
  } catch (err) {
    await removeStored(file); // never leave an orphaned private file behind
    throw err;
  }
}

export async function listFiles(userId, projectId, { page, limit, kind }) {
  const { owner } = await findProjectFor(userId, projectId);
  const filter = {
    project: projectId,
    deletedAt: mongoose.trusted({ $exists: false }),
    ...(kind ? { kind } : {}),
    ...(owner ? {} : { customerOnly: false }),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    ProjectFile.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ProjectFile.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// The uploader or the project's customer can remove a file.
export async function removeFile(userId, projectId, fileId) {
  const { owner } = await findProjectFor(userId, projectId);
  const doc = await ProjectFile.findOne({
    _id: fileId,
    project: projectId,
    deletedAt: mongoose.trusted({ $exists: false }),
  });
  if (!doc || (!owner && (doc.customerOnly || String(doc.uploadedBy) !== String(userId)))) {
    throw AppError.notFound('File not found');
  }
  if (!owner && String(doc.uploadedBy) !== String(userId))
    throw AppError.notFound('File not found');
  const marked = await ProjectFile.findOneAndUpdate(
    { _id: fileId, deletedAt: mongoose.trusted({ $exists: false }) },
    { $set: { deletedAt: new Date() } },
  );
  if (marked) await removeStored(doc.file);
}
