import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

// Development/testing gateway. It behaves like a real hosted-checkout gateway: the server creates an
// order, the customer "pays" on the gateway's page, and the gateway calls our webhook with an
// HMAC-SHA256 signature over the raw body. The sandbox is refused in production (see env.js).
export const SIGNATURE_HEADER = 'x-signature';

// Without PAYMENT_WEBHOOK_SECRET (development only) a random per-process secret is used.
const secret = env.PAYMENT_WEBHOOK_SECRET ?? randomBytes(32).toString('hex');

export function signPayload(rawBody) {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function signatureMatches(rawBody, received) {
  if (typeof received !== 'string' || !/^[0-9a-f]{64}$/i.test(received)) return false;
  const expected = Buffer.from(signPayload(rawBody), 'hex');
  const actual = Buffer.from(received, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const eventSchema = z.strictObject({
  eventId: z.string().min(8).max(150),
  providerOrderId: z.string().min(1).max(120),
  type: z.enum(['capture', 'failure']),
  amountPaisa: z.number().int().min(0),
  currency: z.literal('PKR'),
  occurredAt: z.iso.datetime(),
  failureCode: z.string().max(100).optional(),
});

export const sandboxGateway = {
  name: 'sandbox',
  // What this provider can really do. The platform collects money itself and pays workers through the
  // wallet/payout flow, so no split settlement or automatic payouts are needed or claimed.
  capabilities: Object.freeze({ splitSettlement: false, automaticPayouts: false, refunds: true }),

  async createCheckout() {
    const providerOrderId = `sbx_${randomUUID().replaceAll('-', '')}`;
    return { providerOrderId, checkoutUrl: `${env.CLIENT_URL[0]}/sandbox-pay/${providerOrderId}` };
  },

  // Throws 401 for a bad/missing signature or a stale timestamp; otherwise returns the verified event.
  verifyWebhook({ rawBody, headers, now = new Date() }) {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw AppError.badRequest('Empty webhook body', { code: 'WEBHOOK_BODY_INVALID' });
    }
    if (!signatureMatches(rawBody, headers[SIGNATURE_HEADER])) {
      throw AppError.unauthorized('Invalid webhook signature', {
        code: 'WEBHOOK_SIGNATURE_INVALID',
      });
    }
    let parsed;
    try {
      parsed = eventSchema.parse(JSON.parse(rawBody.toString('utf8')));
    } catch {
      throw AppError.badRequest('Malformed webhook payload', { code: 'WEBHOOK_BODY_INVALID' });
    }
    const ageSeconds = Math.abs(now.getTime() - new Date(parsed.occurredAt).getTime()) / 1000;
    if (ageSeconds > env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS) {
      throw AppError.unauthorized('Webhook timestamp is outside the allowed window', {
        code: 'WEBHOOK_STALE',
      });
    }
    return { ...parsed, occurredAt: new Date(parsed.occurredAt), signatureVerified: true };
  },

  // Sandbox refunds always succeed; a real adapter calls the provider API with the idempotency key.
  async refund({ idempotencyKey }) {
    return { providerRefundId: `sbxr_${idempotencyKey.replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}` };
  },

  // Dev/test helper: builds a correctly signed webhook (raw body + headers) for an order.
  buildSignedEvent({ providerOrderId, amountPaisa, type = 'capture', eventId, now = new Date() }) {
    const body = {
      eventId: eventId ?? `evt_${randomUUID().replaceAll('-', '')}`,
      providerOrderId,
      type,
      amountPaisa: type === 'capture' ? amountPaisa : 0,
      currency: 'PKR',
      occurredAt: now.toISOString(),
      ...(type === 'failure' ? { failureCode: 'sandbox_declined' } : {}),
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    return { rawBody, headers: { [SIGNATURE_HEADER]: signPayload(rawBody) } };
  },
};
