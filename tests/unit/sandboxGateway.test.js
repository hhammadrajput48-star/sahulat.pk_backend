import { describe, expect, it } from 'vitest';
import {
  SIGNATURE_HEADER,
  sandboxGateway,
} from '../../src/integrations/payments/sandbox.gateway.js';

const event = (over = {}) =>
  sandboxGateway.buildSignedEvent({ providerOrderId: 'sbx_abc', amountPaisa: 500000, ...over });

describe('sandbox gateway webhook verification', () => {
  it('accepts a correctly signed event and returns it parsed', () => {
    const { rawBody, headers } = event();
    const verified = sandboxGateway.verifyWebhook({ rawBody, headers });
    expect(verified).toMatchObject({
      providerOrderId: 'sbx_abc',
      type: 'capture',
      amountPaisa: 500000,
      signatureVerified: true,
    });
    expect(verified.occurredAt).toBeInstanceOf(Date);
  });

  it('rejects a missing, malformed or wrong signature with 401', () => {
    const { rawBody } = event();
    for (const sig of [undefined, '', 'not-hex', 'a'.repeat(64), 'a'.repeat(63)]) {
      expect(() =>
        sandboxGateway.verifyWebhook({ rawBody, headers: { [SIGNATURE_HEADER]: sig } }),
      ).toThrow(expect.objectContaining({ statusCode: 401 }));
    }
  });

  it('rejects a body that was changed after signing (amount tampering)', () => {
    const { rawBody, headers } = event();
    const tampered = Buffer.from(rawBody.toString().replace('500000', '1'));
    expect(() => sandboxGateway.verifyWebhook({ rawBody: tampered, headers })).toThrow(
      expect.objectContaining({ code: 'WEBHOOK_SIGNATURE_INVALID' }),
    );
  });

  it('rejects an old (replayed) event even though its signature is valid', () => {
    const { rawBody, headers } = event({ now: new Date(Date.now() - 60 * 60_000) });
    expect(() => sandboxGateway.verifyWebhook({ rawBody, headers })).toThrow(
      expect.objectContaining({ code: 'WEBHOOK_STALE' }),
    );
  });

  it('rejects empty and non-JSON bodies', () => {
    expect(() => sandboxGateway.verifyWebhook({ rawBody: Buffer.alloc(0), headers: {} })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('does not claim split settlement or automatic payouts', () => {
    expect(sandboxGateway.capabilities).toMatchObject({
      splitSettlement: false,
      automaticPayouts: false,
    });
  });
});
