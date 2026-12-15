import { createHmac, timingSafeEqual } from 'node:crypto';

// Twilio request signature: HMAC-SHA1 (key = auth token) over the full public URL followed by every POST
// parameter as name+value, sorted by name; base64. https://www.twilio.com/docs/usage/security
export function twilioSignature(authToken, url, params = {}) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + String(params[key] ?? ''), url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function isValidTwilioRequest(authToken, url, params, received) {
  if (typeof received !== 'string' || received.length > 100) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const actual = Buffer.from(received);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const escapeXml = (text) =>
  String(text).replace(/[<>&'"\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, (c) => {
    const map = { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' };
    return map[c] ?? '';
  });

// Small TwiML builder. Every spoken text is XML-escaped and length-capped: the AI's words are untrusted.
export const say = (text, language) =>
  `<Say language="${escapeXml(language)}">${escapeXml(String(text).slice(0, 600))}</Say>`;

export const gatherSpeech = ({ action, language, prompt }) =>
  `<Gather input="speech" language="${escapeXml(language)}" speechTimeout="auto" timeout="6" action="${escapeXml(action)}" method="POST">${prompt}</Gather>`;

export const gatherDigit = ({ action, prompt }) =>
  `<Gather input="dtmf" numDigits="1" timeout="8" action="${escapeXml(action)}" method="POST">${prompt}</Gather>`;

export const twiml = (...parts) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response>${parts.join('')}</Response>`;
export const hangup = () => '<Hangup/>';
