import { URLSearchParams } from 'node:url';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

// JazzCash "page redirection" (hosted checkout):
//  1. The server builds a signed form. The browser POSTs it to JazzCash, where the customer pays.
//  2. JazzCash sends the browser back (POST) to our return URL with the result, signed the same way.
//  3. We verify the signature BEFORE trusting anything, compare the amount with our own order, then apply it.
// Money is always integer paisa; JazzCash's pp_Amount is also "rupees x 100", so the two match exactly.
//
// NOT VERIFIED against a live JazzCash account (none is available during development). Before going live,
// run a sandbox payment end to end and confirm: the checkout URL, the secure-hash format (JAZZCASH_HASH_FORMAT),
// and the response codes (JAZZCASH_SUCCESS_CODES / JAZZCASH_PENDING_CODES). A wrong value fails SAFE: no
// payment is ever marked paid unless its signature, amount and response code all check out.

const codes = (list) =>
  new Set(
    list
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
  );

// Pakistan time (UTC+5, no daylight saving) as yyyyMMddHHmmss, which is what JazzCash expects.
export function pktTimestamp(date) {
  return new Date(date.getTime() + 5 * 3_600_000).toISOString().replace(/\D/g, '').slice(0, 14);
}
function parsePktTimestamp(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? '');
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+05:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Secure hash: only fields whose name starts with "pp" and whose value is not empty, sorted by name, joined
// with "&", prefixed with the integrity salt; HMAC-SHA256 with the salt as the key; upper-case hex.
//  - "values" (default): salt&value1&value2...
//  - "pairs": salt&name1=value1&name2=value2...
export function computeSecureHash(fields, { salt, format = 'values' }) {
  const parts = Object.keys(fields)
    .filter((k) => k.startsWith('pp') && k !== 'pp_SecureHash' && String(fields[k] ?? '') !== '')
    .sort()
    .map((k) => (format === 'pairs' ? `${k}=${fields[k]}` : String(fields[k])));
  return createHmac('sha256', salt)
    .update([salt, ...parts].join('&'), 'latin1')
    .digest('hex')
    .toUpperCase();
}

function hashMatches(fields, received) {
  if (typeof received !== 'string' || !/^[0-9a-f]{64}$/i.test(received)) return false;
  const expected = Buffer.from(
    computeSecureHash(fields, {
      salt: env.JAZZCASH_INTEGRITY_SALT,
      format: env.JAZZCASH_HASH_FORMAT,
    }),
    'hex',
  );
  const actual = Buffer.from(received, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// The signed form for an order. It is rebuilt from the stored order every time (nothing secret is stored).
export function buildCheckoutForm(order) {
  const fields = {
    pp_Version: '1.1',
    pp_TxnType: '',
    pp_Language: 'EN',
    pp_MerchantID: env.JAZZCASH_MERCHANT_ID,
    pp_SubMerchantID: '',
    pp_Password: env.JAZZCASH_PASSWORD,
    pp_BankID: '',
    pp_ProductID: '',
    pp_TxnRefNo: order.providerOrderId,
    pp_Amount: String(order.amountPaisa),
    pp_TxnCurrency: 'PKR',
    pp_TxnDateTime: pktTimestamp(order.createdAt),
    pp_BillReference: `SAH${String(order._id).slice(-12)}`,
    pp_Description: 'Sahulat.pk service payment', // ASCII only: the hash is computed over Latin-1 text
    pp_TxnExpiryDateTime: pktTimestamp(order.expiresAt),
    pp_ReturnURL: `${env.API_PUBLIC_URL}/api/v1/payments/return`,
    ppmpf_1: '',
    ppmpf_2: '',
    ppmpf_3: '',
    ppmpf_4: '',
    ppmpf_5: '',
  };
  fields.pp_SecureHash = computeSecureHash(fields, {
    salt: env.JAZZCASH_INTEGRITY_SALT,
    format: env.JAZZCASH_HASH_FORMAT,
  });
  return { method: 'POST', action: env.JAZZCASH_CHECKOUT_URL, fields };
}

const malformed = () =>
  AppError.badRequest('Malformed payment notification', { code: 'WEBHOOK_BODY_INVALID' });

export const jazzcashGateway = {
  name: 'jazzcash',
  // Refunds are done by the finance team in the JazzCash merchant portal; the admin then records the reference.
  capabilities: Object.freeze({ splitSettlement: false, automaticPayouts: false, refunds: false }),

  async createCheckout() {
    // pp_TxnRefNo must be unique per transaction and short: T + time + 4 random digits (19 characters).
    const providerOrderId = `T${pktTimestamp(new Date())}${String(randomInt(0, 10_000)).padStart(4, '0')}`;
    return { providerOrderId, checkoutUrl: env.JAZZCASH_CHECKOUT_URL };
  },

  checkoutForm: buildCheckoutForm,

  // The body is the form JazzCash posts to the return URL. Returns a verified, normalized event.
  verifyWebhook({ rawBody }) {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) throw malformed();
    const fields = {};
    for (const [k, v] of new URLSearchParams(rawBody.toString('latin1'))) {
      if (k.length > 60 || v.length > 500) throw malformed();
      fields[k] = v;
    }
    if (!hashMatches(fields, fields.pp_SecureHash)) {
      throw AppError.unauthorized('Invalid payment signature', {
        code: 'WEBHOOK_SIGNATURE_INVALID',
      });
    }
    const ref = fields.pp_TxnRefNo;
    const responseCode = fields.pp_ResponseCode ?? '';
    if (!ref || !responseCode || !/^\d{1,20}$/.test(fields.pp_Amount ?? '')) throw malformed();

    const type = codes(env.JAZZCASH_SUCCESS_CODES).has(responseCode)
      ? 'capture'
      : codes(env.JAZZCASH_PENDING_CODES).has(responseCode)
        ? 'pending'
        : 'failure';
    return {
      eventId: `jc_${ref}_${responseCode}`,
      providerOrderId: ref,
      type,
      amountPaisa: type === 'capture' ? Number(fields.pp_Amount) : 0,
      currency: 'PKR',
      occurredAt: parsePktTimestamp(fields.pp_TxnDateTime) ?? new Date(),
      failureCode: type === 'failure' ? `JAZZCASH_${responseCode}`.slice(0, 100) : undefined,
      signatureVerified: true,
    };
  },

  async refund() {
    throw AppError.badRequest(
      'JazzCash refunds are made in the JazzCash merchant portal. Record its reference as providerRefundId.',
      { code: 'MANUAL_REFUND_REQUIRED' },
    );
  },
};
