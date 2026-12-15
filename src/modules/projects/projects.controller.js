import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentProject } from './projects.presenter.js';
import * as service from './projects.service.js';

const idOf = (req) => req.valid.params.id;
const out = (req, project) => ({ project: presentProject(project, req.user.id) });
const audit = (req, action, id, changes) =>
  recordAudit(req, { action, entity: { kind: 'Project', id }, changes });

export async function create(req, res) {
  const project = await service.createProject(req.user.id, req.valid.body);
  await audit(req, 'project.create', project._id);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Project created as a draft',
    data: out(req, project),
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listProjects(req.user, req.valid.query);
  return sendSuccess(res, {
    data: { projects: items.map((p) => presentProject(p, req.user.id, { full: false })) },
    meta,
  });
}

export async function get(req, res) {
  return sendSuccess(res, { data: out(req, await service.getProject(req.user.id, idOf(req))) });
}

export async function update(req, res) {
  const project = await service.updateProject(req.user.id, idOf(req), req.valid.body);
  await audit(req, 'project.update', project._id, { fields: Object.keys(req.valid.body) });
  return sendSuccess(res, { message: 'Project updated', data: out(req, project) });
}

// publish / start / hold / resume / cancel / complete share one shape.
const action = (name, message, run) => async (req, res) => {
  const project = await run(req);
  await audit(
    req,
    `project.${name}`,
    project._id,
    req.valid.body?.reason ? { reason: req.valid.body.reason } : undefined,
  );
  return sendSuccess(res, { message, data: out(req, project) });
};
export const publish = action('publish', 'Project published', (req) =>
  service.publishProject(req.user.id, idOf(req)),
);
export const start = action('start', 'Project started', (req) =>
  service.startProject(req.user.id, idOf(req)),
);
export const hold = action('hold', 'Project put on hold', (req) =>
  service.holdProject(req.user.id, idOf(req), req.valid.body.reason),
);
export const resume = action('resume', 'Project resumed', (req) =>
  service.resumeProject(req.user.id, idOf(req)),
);
export const cancel = action('cancel', 'Project cancelled', (req) =>
  service.cancelProject(req.user.id, idOf(req), req.valid.body.reason),
);
export const complete = action('complete', 'Project completed', (req) =>
  service.completeProject(req.user.id, idOf(req)),
);
export const dispute = action('dispute', 'Dispute opened. An admin will review it.', (req) =>
  service.openDispute(req.user.id, idOf(req), req.valid.body.reason),
);

export async function addParticipant(req, res) {
  const project = await service.addParticipant(req.user.id, idOf(req), req.valid.body);
  await audit(req, 'project.participant.add', project._id, { worker: req.valid.body.workerId });
  return sendSuccess(res, { statusCode: 201, message: 'Worker added', data: out(req, project) });
}

export async function removeParticipant(req, res) {
  const { id, userId } = req.valid.params;
  const project = await service.removeParticipant(req.user.id, id, userId);
  await audit(req, 'project.participant.remove', project._id, { worker: userId });
  return sendSuccess(res, { message: 'Worker removed', data: out(req, project) });
}

// ----- admin -----
export async function adminList(req, res) {
  const { items, meta } = await service.adminListProjects(req.valid.query);
  return sendSuccess(res, {
    data: { projects: items.map((p) => presentProject(p, req.user.id, { full: false })) },
    meta,
  });
}

export async function adminGet(req, res) {
  return sendSuccess(res, { data: out(req, await service.adminGetProject(idOf(req))) });
}

export async function adminResolve(req, res) {
  const { id, disputeId } = req.valid.params;
  const project = await service.adminResolveDispute(req.user.id, id, disputeId, req.valid.body);
  await audit(req, 'project.dispute.resolve', project._id, {
    disputeId,
    action: req.valid.body.action,
  });
  return sendSuccess(res, { message: 'Dispute resolved', data: out(req, project) });
}
