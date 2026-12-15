import { URLSearchParams } from 'node:url';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SALT = 'unit-test-integrity-salt';
const order = {
  _id: '507f1f77bcf86cd799439011',
  providerOrderId: 'T202612121200000001',
  amountPaisa: 450000,
  createdAt: new Date('2026-12-12T07:00:00Z'), // 12:00 in Pakistan
  expiresAt: new Date('2026-12-12T07:30:00Z'),
};

async function load(extra = {}) {
  vi.resetModules();
  const values = {
    PAYMENT_PROVIDER: 'jazzcash',
    JAZZCASH_MERCHANT_ID: 'MC0001',
    JAZZCASH_PASSWORD: 'merchant-password',
    JAZZCASH_INTEGRITY_SALT: SALT,
    JAZZCASH_CHECKOUT_URL: 'https://pay.example.test/checkout',
    API_PUBLIC_URL: 'https://api.example.com',
    ...extra,
  };
  for (const [k, v] of Object.entries(values)) vi.stubEnv(k, v);
  return import('../../src/integrations/payments/jazzcash.gateway.js');
}

// What JazzCash would post back: signed with the same algorithm, written independently of the code under test.
const signed = (fields, format = 'values') => {
  const parts = Object.keys(fields)
    .filter((k) => k.startsWith('pp') && fields[k] !== '')
    .sort()
    .map((k) => (format === 'pairs' ? `${k}=${fields[k]}` : fields[k]));
  const hash = createHmac('sha256', SALT)
    .update([SALT, ...parts].join('&'))
    .digest('hex')
    .toUpperCase();
  return Buffer.from(new URLSearchParams({ ...fields, pp_SecureHash: hash }).toString());
};
const result = (over = {}) => ({
  pp_TxnRefNo: order.providerOrderId,
  pp_Amount: String(order.amountPaisa),
  pp_ResponseCode: '000',
  pp_ResponseMessage: 'Thank you for using JazzCash',
  pp_TxnDateTime: '20261212120500',
  pp_TxnCurrency: 'PKR',
  ...over,
});

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

describe('JazzCash checkout form', () => {
  it('is signed, in paisa, in Pakistan time, and sends the customer back to our API', async () => {
    const { buildCheckoutForm, computeSecureHash } = await load();
    const form = buildCheckoutForm(order);
    expect(form.method).toBe('POST');
    expect(form.action).toBe('https://pay.example.test/checkout');
    const f = form.fields;
    expect(f.pp_Amount).toBe('450000');
    expect(f.pp_TxnRefNo).toBe(order.providerOrderId);
    expect(f.pp_TxnDateTime).toBe('20261212120000');
    expect(f.pp_TxnExpiryDateTime).toBe('20261212123000');
    expect(f.pp_ReturnURL).toBe('https://api.example.com/api/v1/payments/return');
    expect(f.pp_SecureHash).toMatch(/^[0-9A-F]{64}$/);
    expect(f.pp_SecureHash).toBe(computeSecureHash(f, { salt: SALT }));
    expect(JSON.stringify(f)).not.toContain(SALT); // the salt itself is never sent to the browser
  });

  it('changes when any signed value changes', async () => {
    const { buildCheckoutForm } = await load();
    const a = buildCheckoutForm(order).fields.pp_SecureHash;
    const b = buildCheckoutForm({ ...order, amountPaisa: 1 }).fields.pp_SecureHash;
    expect(a).not.toBe(b);
  });

  it('creates short unique transaction references', async () => {
    const { jazzcashGateway } = await load();
    const ids = new Set();
    for (let i = 0; i < 50; i++)
      ids.add((await jazzcashGateway.createCheckout({ order })).providerOrderId);
    for (const id of ids) expect(id).toMatch(/^T\d{18}$/);
    expect(ids.size).toBeGreaterThan(45);
  });
});

describe('JazzCash return / notification', () => {
  it('accepts a correctly signed successful payment', async () => {
    const { jazzcashGateway } = await load();
    const event = jazzcashGateway.verifyWebhook({ rawBody: signed(result()) });
    expect(event).toMatchObject({
      type: 'capture',
      providerOrderId: order.providerOrderId,
      amountPaisa: 450000,
      signatureVerified: true,
      eventId: `jc_${order.providerOrderId}_000`,
    });
    expect(event.occurredAt.toISOString()).toBe('2026-12-12T07:05:00.000Z');
  });

  it('rejects a missing, wrong or tampered signature', async () => {
    const { jazzcashGateway } = await load();
    const good = signed(result()).toString();
    const tampered = good.replace('pp_Amount=450000', 'pp_Amount=1');
    const noHash = new URLSearchParams(result()).toString();
    for (const body of [
      tampered,
      noHash,
      `${good}&extra=1`.replace(/pp_SecureHash=[0-9A-F]+/, 'pp_SecureHash=ABC'),
    ]) {
      expect(() => jazzcashGateway.verifyWebhook({ rawBody: Buffer.from(body) })).toThrow(
        /signature/i,
      );
    }
    expect(() => jazzcashGateway.verifyWebhook({ rawBody: Buffer.alloc(0) })).toThrow();
  });

  it('a signature made with another salt is refused', async () => {
    const { jazzcashGateway } = await load({
      JAZZCASH_INTEGRITY_SALT: 'a-completely-different-salt',
    });
    expect(() => jazzcashGateway.verifyWebhook({ rawBody: signed(result()) })).toThrow(
      /signature/i,
    );
  });

  it('classifies response codes: paid, still pending, or failed', async () => {
    const { jazzcashGateway } = await load();
    const type = (code) =>
      jazzcashGateway.verifyWebhook({ rawBody: signed(result({ pp_ResponseCode: code })) });
    expect(type('121').type).toBe('capture');
    expect(type('124').type).toBe('pending');
    const failed = type('999');
    expect(failed).toMatchObject({ type: 'failure', amountPaisa: 0, failureCode: 'JAZZCASH_999' });
  });

  it('supports the alternative hash format when configured', async () => {
    const { jazzcashGateway } = await load({ JAZZCASH_HASH_FORMAT: 'pairs' });
    expect(jazzcashGateway.verifyWebhook({ rawBody: signed(result(), 'pairs') }).type).toBe(
      'capture',
    );
    expect(() => jazzcashGateway.verifyWebhook({ rawBody: signed(result(), 'values') })).toThrow();
  });

  it('refuses malformed notifications even when signed', async () => {
    const { jazzcashGateway } = await load();
    expect(() =>
      jazzcashGateway.verifyWebhook({ rawBody: signed(result({ pp_Amount: 'abc' })) }),
    ).toThrow(/Malformed/);
    expect(() =>
      jazzcashGateway.verifyWebhook({ rawBody: signed(result({ pp_TxnRefNo: '' })) }),
    ).toThrow(/Malformed/);
  });

  it('has no refund API: refunds are recorded by hand', async () => {
    const { jazzcashGateway } = await load();
    expect(jazzcashGateway.capabilities.refunds).toBe(false);
    await expect(jazzcashGateway.refund()).rejects.toMatchObject({
      code: 'MANUAL_REFUND_REQUIRED',
    });
  });
});
