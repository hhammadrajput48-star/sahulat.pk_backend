import { randomUUID } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';

// 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHLEa3QAAAABJRU5ErkJggg==',
  'base64',
);

async function readReason(res) {
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  // Cloudinary puts the real reason in the X-Cld-Error header (the SDK hides it for non-JSON replies).
  return (
    res.headers.get('x-cld-error') ??
    json?.error?.message ??
    (text.trim().slice(0, 200) || '(no message)')
  );
}

// Does what the SDK does (a signed upload), but reports the HTTP status and Cloudinary's own explanation.
// Tries the app's kind of upload ("private") and a normal one, so you can tell WHICH is refused.
// Anything it manages to upload is deleted again. The secret is used for signing only and never returned.
export async function diagnoseUpload({
  cloudName,
  apiKey,
  apiSecret,
  baseUrl = 'https://api.cloudinary.com',
}) {
  const results = [];
  for (const [label, type] of [
    ['private upload (what this app uses)', 'private'],
    ['normal upload', 'upload'],
  ]) {
    const params = {
      public_id: `healthcheck/diag-${randomUUID()}`,
      timestamp: Math.floor(Date.now() / 1000),
      type,
    };
    const form = new FormData();
    for (const [k, v] of Object.entries({
      ...params,
      api_key: apiKey,
      signature: cloudinary.utils.api_sign_request(params, apiSecret),
    })) {
      form.append(k, String(v));
    }
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'diag.png');

    try {
      const res = await fetch(`${baseUrl}/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: form,
      });
      const result = {
        label,
        status: res.status,
        ok: res.ok,
        message: res.ok ? 'accepted' : await readReason(res),
      };
      if (res.ok) {
        const del = { public_id: params.public_id, type, timestamp: Math.floor(Date.now() / 1000) };
        const delForm = new FormData();
        for (const [k, v] of Object.entries({
          ...del,
          api_key: apiKey,
          signature: cloudinary.utils.api_sign_request(del, apiSecret),
        })) {
          delForm.append(k, String(v));
        }
        await fetch(`${baseUrl}/v1_1/${cloudName}/image/destroy`, {
          method: 'POST',
          body: delForm,
        }).catch(() => {});
      }
      results.push(result);
    } catch (err) {
      results.push({ label, status: 0, ok: false, message: err.message });
    }
  }
  return results;
}

export function explain(message) {
  const m = String(message);
  if (/disabled/i.test(m))
    return 'The cloud is DISABLED. Finish the email verification Cloudinary sent you, or contact Cloudinary support.';
  if (/quota|limit|exceed|credit|plan/i.test(m))
    return 'An account limit or plan restriction is blocking uploads. Check Console > Dashboard > Usage, delete test files, or upgrade.';
  if (/signature|secret/i.test(m))
    return 'The secret does not match the key. Copy the secret that belongs to THIS key.';
  if (/api.?key/i.test(m)) return 'The API key is wrong or disabled.';
  if (/format|extension|not allowed|restrict|blocked/i.test(m))
    return 'This file type is blocked. See Console > Settings > Security > Restricted media types.';
  if (/private|authenticated|type/i.test(m))
    return 'The "private" delivery type is not allowed for this account or key.';
  return 'Send this message to support or to me.';
}
