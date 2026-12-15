import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentMilestone } from './milestones.presenter.js';
import * as service from './milestones.service.js';

const idOf = (req) => req.valid.params.id;
const audit = (req, action, m, changes) =>
  recordAudit(req, { action, entity: { kind: 'ProjectMilestone', id: m._id }, changes });
const out = (m) => ({ milestone: presentMilestone(m) });

export async function create(req, res) {
  const m = await service.createMilestone(req.user.id, req.valid.body);
  await audit(req, 'milestone.create', m, {
    amountPaisa: m.amountPaisa,
    project: String(m.project),
  });
  return sendSuccess(res, { statusCode: 201, message: 'Milestone created', data: out(m) });
}

export async function list(req, res) {
  const { items, meta } = await service.listMilestones(req.user, req.valid.query);
  return sendSuccess(res, { data: { milestones: items.map(presentMilestone) }, meta });
}

export async function get(req, res) {
  return sendSuccess(res, { data: out(await service.getMilestone(req.user, idOf(req))) });
}

export async function update(req, res) {
  const m = await service.updateMilestone(req.user.id, idOf(req), req.valid.body);
  await audit(req, 'milestone.update', m, { fields: Object.keys(req.valid.body) });
  return sendSuccess(res, { message: 'Milestone updated', data: out(m) });
}

const step = (name, message, run) => async (req, res) => {
  const m = await run(req);
  await audit(
    req,
    `milestone.${name}`,
    m,
    req.valid.body?.reason ? { reason: req.valid.body.reason } : undefined,
  );
  return sendSuccess(res, { message, data: out(m) });
};
export const start = step('start', 'Milestone started', (req) =>
  service.startMilestone(req.user.id, idOf(req)),
);
export const submit = step('submit', 'Milestone submitted for approval', (req) =>
  service.submitMilestone(req.user.id, idOf(req)),
);
export const approve = step('approve', 'Milestone approved', (req) =>
  service.approveMilestone(req.user.id, idOf(req)),
);
export const reject = step('reject', 'Milestone sent back for changes', (req) =>
  service.rejectMilestone(req.user.id, idOf(req), req.valid.body.reason),
);
