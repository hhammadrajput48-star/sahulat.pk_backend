import { ACCESS_COOKIE_NAME } from '../config/constants.js';
import { User } from '../models/User.js';
import { resolveUserFromToken } from '../middleware/authenticate.js';

// Small, strict cookie reader (only what we need): "a=1; b=2" -> { a: '1', b: '2' }.
export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || header.length > 4096) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    let value = part.slice(i + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      /* ignore malformed values */
    }
  }
  return out;
}

// Browsers send the HttpOnly login cookie on the handshake. Non-browser clients may pass auth.token.
export function tokenFromHandshake(handshake) {
  const cookie = parseCookies(handshake.headers?.cookie)[ACCESS_COOKIE_NAME];
  if (cookie) return cookie;
  const token = handshake.auth?.token;
  return typeof token === 'string' && token.length < 2000 ? token : null;
}

export async function authenticateHandshake(handshake) {
  const token = tokenFromHandshake(handshake);
  if (!token) throw new Error('Authentication required');
  return resolveUserFromToken(token);
}

// Called before every event: the same checks HTTP does on every request (token not expired, user still
// active, not logged out everywhere). Returns false when the socket must be closed.
export async function sessionStillValid(socketData) {
  if (Date.now() >= socketData.expiresAt) return false;
  const row = await User.findById(socketData.user.id).select('status tokenVersion').lean();
  return Boolean(
    row &&
    row.tokenVersion === socketData.tokenVersion &&
    row.status !== 'suspended' &&
    row.status !== 'deleted',
  );
}
