import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

// One-time codes are stored only as an HMAC (keyed with COOKIE_SECRET), expire automatically, allow a
// limited number of guesses and cannot be re-requested faster than the resend cool-down.

const hashCode = (purpose, subject, code) =>
  createHmac('sha256', env.COOKIE_SECRET).update(`${purpose}|${subject}|${code}`).digest('hex');

const codeKey = (purpose, subject) => `otp:${purpose}:${subject}`;
const attemptsKey = (purpose, subject) => `otp:attempts:${purpose}:${subject}`;
const cooldownKey = (purpose, subject) => `otp:cooldown:${purpose}:${subject}`;

export async function issueOtp(kv, { purpose, subject }) {
  if (env.OTP_RESEND_COOLDOWN_SECONDS > 0) {
    const requests = await kv.incr(cooldownKey(purpose, subject), env.OTP_RESEND_COOLDOWN_SECONDS);
    if (requests > 1) {
      const wait = Math.max(await kv.ttl(cooldownKey(purpose, subject)), 1);
      throw new AppError(`Please wait ${wait} seconds before requesting another code`, 429, {
        code: 'OTP_COOLDOWN',
      });
    }
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const ttl = env.OTP_TTL_MINUTES * 60;
  await kv.set(codeKey(purpose, subject), hashCode(purpose, subject, code), ttl);
  await kv.del(attemptsKey(purpose, subject));
  return code;
}

export async function verifyOtp(kv, { purpose, subject, code }) {
  const stored = await kv.get(codeKey(purpose, subject));
  if (!stored) return false;

  const attempts = await kv.incr(attemptsKey(purpose, subject), env.OTP_TTL_MINUTES * 60);
  if (attempts > env.OTP_MAX_ATTEMPTS) {
    await kv.del(codeKey(purpose, subject)); // too many guesses: the code is burned
    return false;
  }

  const expected = Buffer.from(stored, 'hex');
  const actual = Buffer.from(hashCode(purpose, subject, code), 'hex');
  const ok = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (ok) {
    await kv.del(codeKey(purpose, subject));
    await kv.del(attemptsKey(purpose, subject));
  }
  return ok;
}
