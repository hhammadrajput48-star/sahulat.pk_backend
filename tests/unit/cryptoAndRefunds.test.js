import { describe, expect, it } from 'vitest';
import { decryptText, encryptText } from '../../src/utils/crypto.js';
import { workerShareOfRefund } from '../../src/modules/payments/refunds.service.js';
import { requestPayoutBody } from '../../src/modules/payouts/payouts.validators.js';

describe('encryptText / decryptText', () => {
  it('round-trips and never contains the plain text', () => {
    const secret = 'PK36SCBL0000001123456702';
    const stored = encryptText(secret);
    expect(stored).not.toContain(secret);
    expect(stored.startsWith('v1:')).toBe(true);
    expect(decryptText(stored)).toBe(secret);
  });

  it('uses a fresh IV, so the same value encrypts differently each time', () => {
    expect(encryptText('03001234567')).not.toBe(encryptText('03001234567'));
  });

  it('detects tampering', () => {
    const parts = encryptText('03001234567').split(':');
    parts[3] = Buffer.from('tampered-data').toString('base64');
    expect(() => decryptText(parts.join(':'))).toThrow();
  });
});

describe('workerShareOfRefund', () => {
  it('is proportional and rounds down', () => {
    expect(workerShareOfRefund(100000, 450000, 500000)).toBe(90000);
    expect(workerShareOfRefund(500000, 450000, 500000)).toBe(450000);
    expect(workerShareOfRefund(1, 450000, 500000)).toBe(0);
  });
  it('several partial refunds never take back more than the worker earned', () => {
    const parts = [123457, 123457, 123457, 129629];
    const taken = parts.reduce((s, p) => s + workerShareOfRefund(p, 450000, 500000), 0);
    expect(taken).toBeLessThanOrEqual(450000);
  });
});

describe('payout request validation', () => {
  const bank = {
    method: 'bank_transfer',
    accountTitle: 'Bilal Ahmed',
    bankName: 'HBL',
    accountNumber: 'pk36scbl0000001123456702',
  };
  it('accepts a bank account and upper-cases the IBAN', () => {
    const r = requestPayoutBody.parse({ amountPaisa: 100000, destination: bank });
    expect(r.destination.accountNumber).toBe('PK36SCBL0000001123456702');
  });
  it('requires a bank name for bank transfers', () => {
    const noBank = { ...bank, bankName: undefined };
    expect(requestPayoutBody.safeParse({ amountPaisa: 100000, destination: noBank }).success).toBe(
      false,
    );
  });
  it('normalises a JazzCash number and rejects a bad one', () => {
    const ok = requestPayoutBody.parse({
      amountPaisa: 100000,
      destination: {
        method: 'jazzcash',
        accountTitle: 'Bilal Ahmed',
        accountNumber: '0300 1234567',
      },
    });
    expect(ok.destination.accountNumber).toBe('+923001234567');
    expect(
      requestPayoutBody.safeParse({
        amountPaisa: 100000,
        destination: {
          method: 'easypaisa',
          accountTitle: 'Bilal Ahmed',
          accountNumber: '12345678',
        },
      }).success,
    ).toBe(false);
  });
  it('rejects fractional amounts and unknown fields', () => {
    expect(requestPayoutBody.safeParse({ amountPaisa: 10.5, destination: bank }).success).toBe(
      false,
    );
    expect(
      requestPayoutBody.safeParse({ amountPaisa: 1000, destination: bank, worker: 'x' }).success,
    ).toBe(false);
  });
});
