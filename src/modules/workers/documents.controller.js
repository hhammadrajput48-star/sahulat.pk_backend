import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as service from './documents.service.js';

const idOf = (req) => req.valid.params.id;

export async function upload(req, res) {
  const document = await service.submitDocument(req.user.id, req.valid.body, req.file);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Document uploaded. It will be reviewed by our team.',
    data: { document },
  });
}

export async function listMine(req, res) {
  return sendSuccess(res, { data: { documents: await service.listOwnDocuments(req.user.id) } });
}

export async function removeMine(req, res) {
  await service.deleteOwnDocument(req.user.id, idOf(req));
  return sendSuccess(res, { message: 'Document removed' });
}

// ----- admin -----
export async function adminList(req, res) {
  const { items, meta } = await service.listForAdmin(req.valid.query);
  return sendSuccess(res, { data: { documents: items }, meta });
}

export async function adminGet(req, res) {
  return sendSuccess(res, { data: { document: await service.getForAdmin(idOf(req)) } });
}

export async function adminDecide(req, res) {
  const document = await service.decide(req.user.id, idOf(req), req.valid.body);
  await recordAudit(req, {
    action: `worker_document.${req.valid.body.decision}`,
    entity: { kind: 'WorkerDocument', id: document._id },
    changes: { type: document.type, reason: req.valid.body.reason },
  });
  return sendSuccess(res, { message: `Document ${document.status}`, data: { document } });
}
