import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { assertFileIsClean } from '../../integrations/antivirus/index.js';
import { getStorage } from '../../integrations/storage/index.js';
import { AppError } from '../../utils/AppError.js';

export const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const DOCUMENT_MIMES = new Set([...IMAGE_MIMES, 'application/pdf']);
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const maxImageBytes = () => Math.floor(env.FILE_MAX_IMAGE_MB * 1024 * 1024);
export const maxDocumentBytes = () => Math.floor(env.FILE_MAX_DOC_MB * 1024 * 1024);

const invalidFile = (message) =>
  AppError.unprocessable('Validation failed', [{ field: 'file', message }]);

// Re-encoding an image (a) applies its orientation, (b) drops ALL metadata including EXIF GPS location,
// (c) destroys anything hidden inside the file, and (d) caps size/dimensions. Huge "pixel bomb" images are
// refused before decoding.
async function sanitizeImage(buffer, mime) {
  const pipeline = sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'error' })
    .rotate()
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true });
  if (mime === 'image/jpeg') pipeline.jpeg({ quality: 85 });
  else if (mime === 'image/png') pipeline.png({ compressionLevel: 9 });
  else pipeline.webp({ quality: 85 });
  return pipeline.toBuffer();
}

function cleanName(name, ext) {
  const base = path
    .basename(String(name ?? '').replaceAll('\\', '/'))
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 100);
  return base || `upload.${ext}`;
}

// Validates an uploaded file by its REAL content, sanitizes it, stores it privately under a random server-made
// key, and returns the file reference to embed in the owning document.
export async function processUpload(upload, { folder, allowed }) {
  const detected = await fileTypeFromBuffer(upload.buffer);
  if (!detected || !allowed.has(detected.mime)) {
    const types = allowed.has('application/pdf') ? 'JPEG, PNG, WebP or PDF' : 'JPEG, PNG or WebP';
    throw invalidFile(`Unsupported file type. Allowed: ${types}`);
  }

  // Scan the ORIGINAL bytes first (images are re-encoded afterwards, PDFs are stored as they are).
  await assertFileIsClean(upload.buffer, { filename: upload.originalname });

  let buffer = upload.buffer;
  if (detected.mime !== 'application/pdf') {
    try {
      buffer = await sanitizeImage(buffer, detected.mime);
    } catch {
      throw invalidFile(
        'The image could not be processed (it may be corrupt or too large in dimensions)',
      );
    }
  }

  const ext = EXTENSIONS[detected.mime];
  const storage = getStorage();
  const { publicId } = await storage.put({
    key: `${folder}/${randomUUID()}.${ext}`,
    buffer,
    mimeType: detected.mime,
  });

  return {
    _id: new mongoose.Types.ObjectId(),
    provider: storage.driver,
    publicId,
    resourceType: detected.mime === 'application/pdf' ? 'raw' : 'image',
    mimeType: detected.mime,
    bytes: buffer.length,
    originalName: cleanName(upload.originalname, ext),
    access: 'private',
    uploadedAt: new Date(),
  };
}

// For photos that are only analysed and never stored (e.g. the problem-photo detector): the same real-type check
// and re-encoding (metadata removed) as processUpload, but returns the clean bytes instead of saving them.
export async function sanitizeOnly(upload, { allowed }) {
  const detected = await fileTypeFromBuffer(upload.buffer);
  if (!detected || !allowed.has(detected.mime) || detected.mime === 'application/pdf') {
    throw invalidFile('Unsupported file type. Allowed: JPEG, PNG or WebP');
  }
  try {
    return { buffer: await sanitizeImage(upload.buffer, detected.mime), mimeType: detected.mime };
  } catch {
    throw invalidFile(
      'The image could not be processed (it may be corrupt or too large in dimensions)',
    );
  }
}

// Best-effort cleanup (e.g. the database write failed after the file was stored).
export async function removeStored(file) {
  try {
    await getStorage().remove({ publicId: file.publicId, mimeType: file.mimeType });
  } catch (err) {
    logger.error({ err, publicId: file.publicId }, 'Failed to remove a stored file');
  }
}

// ---------- signed, short-lived, user-bound download links ----------

const signingKey = () => createHmac('sha256', env.COOKIE_SECRET).update('file-url-v1').digest();
const sign = (body) => createHmac('sha256', signingKey()).update(body).digest('base64url');

const invalidLink = () =>
  AppError.forbidden('This file link is invalid or has expired', { code: 'FILE_LINK_INVALID' });

export function signFileToken({ kind, parentId, fileId, userId }, now = Date.now()) {
  const exp = Math.floor(now / 1000) + env.FILE_URL_TTL_SECONDS;
  const body = Buffer.from(
    JSON.stringify({ k: kind, p: String(parentId), f: String(fileId), u: String(userId), e: exp }),
  ).toString('base64url');
  return { token: `${body}.${sign(body)}`, expiresAt: new Date(exp * 1000) };
}

export function verifyFileToken(token, now = Date.now()) {
  const [body, signature, extra] = String(token).split('.');
  if (!body || !signature || extra !== undefined) throw invalidLink();

  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalidLink();

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw invalidLink();
  }
  if (!payload?.k || !payload.p || !payload.f || !payload.u || !(payload.e > now / 1000))
    throw invalidLink();
  return payload;
}
