import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as service from './projectFiles.service.js';

// Never expose the storage key; the client gets a signed, short-lived link through POST /files/sign
// with kind "project.file", parentId = the project id and fileId = this record's id.
export function presentProjectFile(doc) {
  const j = doc.toJSON();
  return {
    id: j.id,
    project: j.project,
    kind: j.kind,
    uploadedBy: j.uploadedBy,
    task: j.task,
    milestone: j.milestone,
    customerOnly: j.customerOnly,
    originalName: j.file?.originalName,
    mimeType: j.file?.mimeType,
    bytes: j.file?.bytes,
    createdAt: j.createdAt,
  };
}

export async function upload(req, res) {
  const doc = await service.addFile(req.user.id, req.valid.params.id, req.valid.body, req.file);
  await recordAudit(req, {
    action: 'project.file.add',
    entity: { kind: 'ProjectFile', id: doc._id },
    changes: { project: String(doc.project), kind: doc.kind },
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: 'File added',
    data: { file: presentProjectFile(doc) },
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listFiles(
    req.user.id,
    req.valid.params.id,
    req.valid.query,
  );
  return sendSuccess(res, { data: { files: items.map(presentProjectFile) }, meta });
}

export async function remove(req, res) {
  const { id, fileId } = req.valid.params;
  await service.removeFile(req.user.id, id, fileId);
  await recordAudit(req, {
    action: 'project.file.remove',
    entity: { kind: 'ProjectFile', id: fileId },
    changes: { project: id },
  });
  return sendSuccess(res, { message: 'File removed' });
}
