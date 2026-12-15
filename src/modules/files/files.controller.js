import { pipeline } from 'node:stream/promises';
import { getStorage } from '../../integrations/storage/index.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { resolveFile } from './files.resolvers.js';
import { signFileToken, verifyFileToken } from './files.service.js';

// Step 1: the client asks for a link. Authorization is checked now...
export async function sign(req, res) {
  const { kind, parentId, fileId } = req.valid.body;
  await resolveFile(req.user, kind, parentId, fileId);
  const { token, expiresAt } = signFileToken({ kind, parentId, fileId, userId: req.user.id });
  return sendSuccess(res, { data: { url: `/api/v1/files/${token}`, expiresAt } });
}

const asciiName = (name) => name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');

// Step 2: ...and again here when the file is actually downloaded. The link only works for the user it was
// issued to, only until it expires, and only while that user still has access.
export async function download(req, res) {
  const payload = verifyFileToken(req.valid.params.token);
  if (payload.u !== req.user.id) {
    throw AppError.forbidden('This file link is invalid or has expired', {
      code: 'FILE_LINK_INVALID',
    });
  }
  const { file, adminAccess } = await resolveFile(req.user, payload.k, payload.p, payload.f);
  if (adminAccess) {
    await recordAudit(req, {
      action: 'file.admin_access',
      entity: { kind: payload.k, id: payload.p },
      changes: { fileId: payload.f },
    });
  }

  const stream = await getStorage().getStream({ publicId: file.publicId, mimeType: file.mimeType });
  const name = file.originalName ?? 'file';
  res.set({
    'Content-Type': file.mimeType,
    // PDFs are downloaded, never rendered inside the site; images are displayed.
    'Content-Disposition': `${file.mimeType === 'application/pdf' ? 'attachment' : 'inline'}; filename="${asciiName(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-site',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  try {
    await pipeline(stream, res);
  } catch (err) {
    if (err?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err; // client simply went away
  }
}
