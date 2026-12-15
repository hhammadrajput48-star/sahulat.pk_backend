import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Wallet, WalletTransaction } from '../../src/models/index.js';
import { postEntry, postReversal } from '../../src/modules/wallet/ledger.service.js';
import { withTransaction } from '../../src/utils/transaction.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { oid } from '../marketplaceHelpers.js';
import { User } from '../../src/models/index.js';

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const credit = (userId, amountPaisa, key) =>
  withTransaction((session) =>
    postEntry({
      userId,
      type: 'earning',
      direction: 'credit',
      amountPaisa,
      idempotencyKey: key,
      session,
    }),
  );
const debit = (userId, amountPaisa, key) =>
  withTransaction((session) =>
    postEntry({
      userId,
      type: 'payout_hold',
      direction: 'debit',
      amountPaisa,
      idempotencyKey: key,
      session,
    }),
  );

async function newUser() {
  return User.create({
    fullName: 'Test Worker',
    email: `w${Math.random()}@example.com`,
    passwordHash: 'x',
    role: 'worker',
  });
}

describe('wallet ledger', () => {
  it('credits and debits in whole paisa and records balance after each entry', async () => {
    const u = await newUser();
    await credit(u._id, 450000, 'earning-1');
    const { entry } = await debit(u._id, 100000, 'hold-0001');
    expect(entry.balanceAfterPaisa).toBe(350000);
    expect((await Wallet.findOne({ user: u._id })).balancePaisa).toBe(350000);
  });

  it('never lets a balance go below zero', async () => {
    const u = await newUser();
    await credit(u._id, 1000, 'earning-1');
    await expect(debit(u._id, 1001, 'hold-0001')).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
    });
    expect((await Wallet.findOne({ user: u._id })).balancePaisa).toBe(1000);
    expect(await WalletTransaction.countDocuments()).toBe(1);
  });

  it('two racing debits cannot both spend the same money', async () => {
    const u = await newUser();
    await credit(u._id, 1000, 'earning-1');
    const results = await Promise.allSettled([
      debit(u._id, 800, 'hold-aaaa'),
      debit(u._id, 800, 'hold-bbbb'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await Wallet.findOne({ user: u._id })).balancePaisa).toBe(200);
  });

  it('is idempotent: repeating a key returns the first entry and changes nothing', async () => {
    const u = await newUser();
    const first = await credit(u._id, 5000, 'earning-1');
    const again = await credit(u._id, 5000, 'earning-1');
    expect(again.replayed).toBe(true);
    expect(String(again.entry._id)).toBe(String(first.entry._id));
    expect((await Wallet.findOne({ user: u._id })).balancePaisa).toBe(5000);
  });

  it('rejects fractional amounts and changes made outside a transaction', async () => {
    const u = await newUser();
    await expect(credit(u._id, 10.5, 'earning-1')).rejects.toThrow(/whole number/);
    await expect(
      postEntry({
        userId: u._id,
        type: 'earning',
        direction: 'credit',
        amountPaisa: 5,
        idempotencyKey: 'earning-2',
      }),
    ).rejects.toThrow(/transaction/);
  });

  it('corrects mistakes with a reversal, once only, and never edits the original', async () => {
    const u = await newUser();
    const { entry } = await credit(u._id, 5000, 'earning-1');
    const reverse = (key) =>
      withTransaction((session) =>
        postReversal({ originalId: entry._id, idempotencyKey: key, createdBy: oid, session }),
      );
    const { entry: reversal } = await reverse('rev-00001');
    expect(reversal).toMatchObject({ type: 'reversal', direction: 'debit', amountPaisa: 5000 });
    expect(String(reversal.reversalOf)).toBe(String(entry._id));
    expect((await Wallet.findOne({ user: u._id })).balancePaisa).toBe(0);
    expect((await Wallet.findOne({ user: u._id })).totalEarnedPaisa).toBe(0);
    await expect(reverse('rev-00002')).rejects.toThrow();
    expect(await WalletTransaction.countDocuments()).toBe(2);
  });

  it('ledger rows cannot be edited or deleted', async () => {
    const u = await newUser();
    const { entry } = await credit(u._id, 5000, 'earning-1');
    await expect(
      WalletTransaction.updateOne({ _id: entry._id }, { $set: { amountPaisa: 9 } }),
    ).rejects.toThrow(/Immutable/);
    await expect(WalletTransaction.deleteOne({ _id: entry._id })).rejects.toThrow(/Immutable/);
  });
});
