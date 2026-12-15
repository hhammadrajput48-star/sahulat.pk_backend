import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './AppError.js';

// AES-256-GCM encryption for small secrets stored in the database (payout account numbers).
// Format: v1:<iv>:<auth tag>:<ciphertext>, all base64. GCM also detects tampering on decrypt.
function key() {
  if (!env.DATA_ENCRYPTION_KEY) {
    throw AppError.serviceUnavailable('Payouts are not configured on this server', {
      code: 'ENCRYPTION_NOT_CONFIGURED',
    });
  }
  return Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64');
}

export function encryptText(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (Buffer.isBuffer(p) ? p.toString('base64') : p))
    .join(':');
}

export function decryptText(payload) {
  const [version, iv, tag, data] = String(payload).split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unsupported encrypted value');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
    'utf8',
  );
}
