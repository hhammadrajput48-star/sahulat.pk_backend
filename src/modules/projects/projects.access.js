import { PARTICIPANT_STATUS } from '../../config/enums.js';
import { Project } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';

export const isOwner = (project, userId) => String(project.customer) === String(userId);
export const isActiveParticipant = (project, userId) =>
  project.participants.some(
    (p) =>
      String(p.user?._id ?? p.user) === String(userId) && p.status === PARTICIPANT_STATUS.ACTIVE,
  );

// The ONE place that decides who may see a project: its customer and its active participants.
// Anybody else gets "not found", exactly as if the project did not exist.
export async function findProjectFor(userId, id, { ownerOnly = false } = {}) {
  const project = await Project.findById(id);
  const allowed =
    project && (isOwner(project, userId) || (!ownerOnly && isActiveParticipant(project, userId)));
  if (!allowed) throw AppError.notFound('Project not found');
  return { project, owner: isOwner(project, userId) };
}
