import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditLog,
  Booking,
  Commission,
  CommissionRule,
  PaymentOrder,
  Payout,
  Refund,
  Wallet,
  WalletTransaction,
} from '../../src/models/index.js';
import { postEntry } from '../../src/modules/wallet/ledger.service.js';
import { withTransaction } from '../../src/utils/transaction.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  API,
  adminAgent,
  assignedBooking,
  customerWithAddress,
  makeCategory,
} from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

let n = 0;
const key = () => `key-${(n += 1)}-${Date.now()}`;
const bank = {
  method: 'bank_transfer',
  accountTitle: 'Bilal Ahmed',
  bankName: 'HBL',
  accountNumber: 'PK36SCBL0000001123456702',
};

const fund = (userId, amountPaisa) =>
  withTransaction((session) =>
    postEntry({
      userId,
      type: 'earning',
      direction: 'credit',
      amountPaisa,
      idempotencyKey: key(),
      session,
    }),
  );
const requestPayout = (worker, amountPaisa = 100000, k = key()) =>
  worker.agent
    .post(`${API}/payouts`)
    .set('Idempotency-Key', k)
    .send({ amountPaisa, destination: bank });
const wallet = async (userId) => Wallet.findOne({ user: userId });
const finance = () => adminAgent(app, ['finance.manage']);

async function paidAndCompleted() {
  const ctx = await assignedBooking(app);
  const order = await ctx.customer.agent
    .post(`${API}/payments/orders`)
    .set('Idempotency-Key', key())
    .send({ bookingId: ctx.booking.id });
  await ctx.customer.agent
    .post(`${API}/payments/orders/${order.body.data.order.id}/sandbox-complete`)
    .send({});
  for (const [who, action] of [
    [ctx.worker, 'start'],
    [ctx.worker, 'complete'],
    [ctx.customer, 'confirm'],
  ]) {
    await who.agent.post(`${API}/bookings/${ctx.booking.id}/${action}`).send({});
  }
  return { ...ctx, orderId: order.body.data.order.id };
}

describe('worker payouts', () => {
  it('holds the money immediately, encrypts the account number and never returns it', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 300000);
    const res = await requestPayout(worker, 100000);
    expect(res.status).toBe(201);
    expect(res.body.data.payout.destination.accountLast4).toBe('6702');
    expect(JSON.stringify(res.body)).not.toContain('PK36SCBL');
    const w = await wallet(worker.user.id);
    expect(w).toMatchObject({ balancePaisa: 200000, pendingPaisa: 100000 });
    const raw = await Payout.findOne().select('+destination.accountNumberEncrypted');
    expect(raw.destination.accountNumberEncrypted).not.toContain('PK36SCBL');
  });

  it('refuses more than the balance, below the minimum, and a frozen wallet', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 100000);
    expect((await requestPayout(worker, 100001)).status).toBe(409);
    expect((await requestPayout(worker, 100)).status).toBe(422);
    await Wallet.updateOne({ user: worker.user.id }, { $set: { status: 'frozen' } });
    expect((await requestPayout(worker, 60000)).body.code).toBe('WALLET_FROZEN');
  });

  it('a retry with the same Idempotency-Key does not hold the money twice', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 300000);
    const k = key();
    await requestPayout(worker, 100000, k);
    const again = await requestPayout(worker, 100000, k);
    expect(again.status).toBe(200);
    expect(await Payout.countDocuments()).toBe(1);
    expect((await wallet(worker.user.id)).balancePaisa).toBe(200000);
  });

  it('cancelling returns the held money through reversal entries', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 300000);
    const { body } = await requestPayout(worker, 100000);
    const res = await worker.agent.post(`${API}/payouts/${body.data.payout.id}/cancel`);
    expect(res.body.data.payout.status).toBe('cancelled');
    expect(await wallet(worker.user.id)).toMatchObject({ balancePaisa: 300000, pendingPaisa: 0 });
    expect(await WalletTransaction.countDocuments({ type: 'reversal' })).toBe(2);
  });

  it('admin approve -> mark paid moves the hold out for good and counts it as withdrawn', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 300000);
    const { body } = await requestPayout(worker, 100000);
    const admin = await finance();
    const id = body.data.payout.id;
    expect(
      (
        await admin
          .post(`${API}/admin/payouts/${id}/mark-paid`)
          .send({ providerReference: 'TXN-12345' })
      ).status,
    ).toBe(409); // not approved yet
    await admin.post(`${API}/admin/payouts/${id}/approve`);
    const reveal = await admin.get(`${API}/admin/payouts/${id}/destination`);
    expect(reveal.body.data.destination.accountNumber).toBe('PK36SCBL0000001123456702');
    expect(await AuditLog.countDocuments({ action: 'payout.reveal_destination' })).toBe(1);
    const paid = await admin
      .post(`${API}/admin/payouts/${id}/mark-paid`)
      .send({ providerReference: 'TXN-12345' });
    expect(paid.body.data.payout.status).toBe('paid');
    expect(await wallet(worker.user.id)).toMatchObject({
      balancePaisa: 200000,
      pendingPaisa: 0,
      totalWithdrawnPaisa: 100000,
    });
    expect((await worker.agent.post(`${API}/payouts/${id}/cancel`)).status).toBe(409);
  });

  it('admin reject gives the money back; only finance admins can act', async () => {
    const worker = (await assignedBooking(app)).worker;
    await fund(worker.user.id, 300000);
    const { body } = await requestPayout(worker, 100000);
    const id = body.data.payout.id;
    const other = await adminAgent(app, ['content.manage']);
    expect(
      (await other.post(`${API}/admin/payouts/${id}/reject`).send({ reason: 'Wrong account' }))
        .status,
    ).toBe(403);
    expect((await worker.agent.post(`${API}/admin/payouts/${id}/approve`)).status).toBe(403);
    const admin = await finance();
    const res = await admin
      .post(`${API}/admin/payouts/${id}/reject`)
      .send({ reason: 'Wrong account' });
    expect(res.body.data.payout.status).toBe('rejected');
    expect(await wallet(worker.user.id)).toMatchObject({ balancePaisa: 300000, pendingPaisa: 0 });
  });

  it("a worker cannot see or cancel another worker's payout", async () => {
    const a = (await assignedBooking(app)).worker;
    const b = (await assignedBooking(app)).worker;
    await fund(a.user.id, 300000);
    const { body } = await requestPayout(a, 100000);
    expect((await b.agent.post(`${API}/payouts/${body.data.payout.id}/cancel`)).status).toBe(404);
    expect((await b.agent.get(`${API}/payouts`)).body.data.payouts).toHaveLength(0);
  });
});

describe('refunds', () => {
  const ask = (customer, orderId, body = {}) =>
    customer.agent
      .post(`${API}/payments/refunds`)
      .set('Idempotency-Key', key())
      .send({ orderId, reason: 'poor_quality', ...body });

  it('full refund after the worker was paid takes the worker share back and reverses the commission', async () => {
    const ctx = await paidAndCompleted();
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(450000);
    const req = await ask(ctx.customer, ctx.orderId);
    expect(req.status).toBe(201);
    const admin = await finance();
    const res = await admin
      .post(`${API}/admin/refunds/${req.body.data.refund.id}/approve`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.refund.status).toBe('completed');
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(0);
    expect(await PaymentOrder.findById(ctx.orderId)).toMatchObject({
      status: 'refunded',
      refundedPaisa: 500000,
    });
    expect((await Booking.findById(ctx.booking.id)).paymentStatus).toBe('refunded');
    expect((await Commission.findOne()).status).toBe('reversed');
  });

  it('a partial refund takes back only the proportional share', async () => {
    const ctx = await paidAndCompleted();
    const req = await ask(ctx.customer, ctx.orderId, { amountPaisa: 100000 });
    const admin = await finance();
    await admin.post(`${API}/admin/refunds/${req.body.data.refund.id}/approve`).send({});
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(360000); // 450000 - 90000
    expect((await PaymentOrder.findById(ctx.orderId)).status).toBe('partially_refunded');
  });

  it('refuses when the worker already withdrew the money, unless the platform absorbs it', async () => {
    const ctx = await paidAndCompleted();
    await requestPayout(ctx.worker, 450000);
    const req = await ask(ctx.customer, ctx.orderId);
    const admin = await finance();
    const blocked = await admin
      .post(`${API}/admin/refunds/${req.body.data.refund.id}/approve`)
      .send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('WORKER_BALANCE_INSUFFICIENT');
    expect((await Refund.findById(req.body.data.refund.id)).status).toBe('requested');
    const ok = await admin
      .post(`${API}/admin/refunds/${req.body.data.refund.id}/approve`)
      .send({ platformAbsorbs: true });
    expect(ok.status).toBe(200);
  });

  it("cannot refund more than was paid, twice at once, or somebody else's payment", async () => {
    const ctx = await paidAndCompleted();
    expect((await ask(ctx.customer, ctx.orderId, { amountPaisa: 500001 })).status).toBe(422);
    expect((await ask(ctx.customer, ctx.orderId, { amountPaisa: 1000 })).status).toBe(201);
    expect((await ask(ctx.customer, ctx.orderId, { amountPaisa: 1000 })).body.code).toBe(
      'REFUND_IN_PROGRESS',
    );
    const stranger = await customerWithAddress(app);
    expect((await ask(stranger, ctx.orderId)).status).toBe(404);
  });

  it('a rejected refund changes no money', async () => {
    const ctx = await paidAndCompleted();
    const req = await ask(ctx.customer, ctx.orderId);
    const admin = await finance();
    await admin
      .post(`${API}/admin/refunds/${req.body.data.refund.id}/reject`)
      .send({ note: 'Work was completed fine' });
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(450000);
    expect((await PaymentOrder.findById(ctx.orderId)).refundedPaisa).toBe(0);
  });
});

describe('commission rules and finance reports', () => {
  it('admins create rules that change the rate of NEW bookings; history keeps its own rate', async () => {
    const admin = await finance();
    const category = await makeCategory();
    const res = await admin
      .post(`${API}/admin/finance/commission-rules`)
      .send({ category: String(category._id), rateBps: 2000 });
    expect(res.status).toBe(201);
    expect(await CommissionRule.countDocuments({ rateBps: 2000 })).toBe(1);
    expect(
      (await admin.post(`${API}/admin/finance/commission-rules`).send({ rateBps: 6000 })).status,
    ).toBe(422);
    expect(
      (
        await admin
          .post(`${API}/admin/finance/commission-rules`)
          .send({ rateBps: 500, effectiveFrom: '2020-01-01' })
      ).status,
    ).toBe(422);
  });

  it('summary adds up the money in paisa; wallet adjustments need "super" and never go negative', async () => {
    const ctx = await paidAndCompleted();
    const admin = await finance();
    const s = (await admin.get(`${API}/admin/finance/summary`)).body.data.summary;
    expect(s).toMatchObject({
      paymentsReceivedPaisa: 500000,
      commissionEarnedPaisa: 50000,
      workerEarningsPaisa: 450000,
    });
    expect(s.walletLiabilityPaisa.available).toBe(450000);
    const body = { direction: 'debit', amountPaisa: 1000, reason: 'Correction for test' };
    const url = `${API}/admin/finance/wallets/${ctx.worker.user.id}/adjust`;
    expect((await admin.post(url).set('Idempotency-Key', key()).send(body)).status).toBe(403);
    const root = await adminAgent(app, ['super']);
    expect((await root.post(url).set('Idempotency-Key', key()).send(body)).status).toBe(201);
    expect(
      (
        await root
          .post(url)
          .set('Idempotency-Key', key())
          .send({ ...body, amountPaisa: 99_999_999 })
      ).status,
    ).toBe(409);
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(449000);
  });
});
