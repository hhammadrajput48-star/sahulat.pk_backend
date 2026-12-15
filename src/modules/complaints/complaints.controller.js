import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentComplaint } from './complaints.presenter.js';
import * as service from './complaints.service.js';

const one = (c, view) => ({ complaint: presentComplaint(c, view) });

export async function create(req, res) {
  const c = await service.createComplaint(req.user.id, req.valid.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Complaint filed. The worker now has time to respond.',
    data: one(c),
  });
}
export async function list(req, res) {
  const { items, meta } = await service.listMine(req.user, req.valid.query);
  return sendSuccess(res, { data: { complaints: items.map((c) => presentComplaint(c)) }, meta });
}
export async function get(req, res) {
  return sendSuccess(res, { data: one(await service.getMine(req.user, req.valid.params.id)) });
}
export async function evidence(req, res) {
  const c = await service.addEvidence(req.user, req.valid.params.id, req.file);
  return sendSuccess(res, { statusCode: 201, message: 'Evidence added', data: one(c) });
}
export async function respond(req, res) {
  const c = await service.respond(req.user.id, req.valid.params.id, req.valid.body.message);
  return sendSuccess(res, { message: 'Response sent', data: one(c) });
}
export async function appeal(req, res) {
  const c = await service.appeal(req.user.id, req.valid.params.id, req.valid.body.message);
  return sendSuccess(res, { message: 'Appeal filed', data: one(c) });
}

// ---- admin (every action is audited) ----
const audited = (action, run) => async (req, res) => {
  const c = await run(req);
  await recordAudit(req, {
    action,
    entity: { kind: 'Complaint', id: c._id },
    changes: { status: c.status },
  });
  return sendSuccess(res, { message: 'Done', data: one(c, 'admin') });
};

export async function adminList(req, res) {
  const { items, meta } = await service.adminList(req.valid.query, req.user.id);
  return sendSuccess(res, {
    data: { complaints: items.map((c) => presentComplaint(c, 'admin')) },
    meta,
  });
}
export async function adminGet(req, res) {
  const c = await service.adminGet(req.valid.params.id);
  // Reading a complaint that includes private evidence and notes is itself audited.
  await recordAudit(req, {
    action: 'complaint.admin.read',
    entity: { kind: 'Complaint', id: c._id },
  });
  return sendSuccess(res, { data: one(c, 'admin') });
}
export const adminStart = audited('complaint.start', (req) =>
  service.start(req.user.id, req.valid.params.id),
);
export const adminNotes = audited('complaint.notes', (req) =>
  service.saveNotes(req.user, req.valid.params.id, req.valid.body.notes),
);
export const adminDecide = audited('complaint.decide', (req) =>
  service.decide(req.user, req.valid.params.id, req.valid.body),
);
export const adminAppeal = audited('complaint.appeal.decide', (req) =>
  service.decideAppeal(req.user, req.valid.params.id, req.valid.body),
);
