import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { sandboxGateway } from '../../src/integrations/payments/sandbox.gateway.js';
import {
  AuditLog,
  Booking,
  Commission,
  PaymentOrder,
  PaymentTransaction,
  Refund,
  Wallet,
  WalletTransaction,
} from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { API, assignedBooking, customerWithAddress } from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

let keyCounter = 0;
const newKey = () => `test-key-${(keyCounter += 1)}-${Date.now()}`;
const pay = (customer, bookingId, key = newKey()) =>
  customer.agent.post(`${API}/payments/orders`).set('Idempotency-Key', key).send({ bookingId });
const sandboxComplete = (customer, orderId, outcome = 'success') =>
  customer.agent.post(`${API}/payments/orders/${orderId}/sandbox-complete`).send({ outcome });
const act = (who, id, action) => who.agent.post(`${API}/bookings/${id}/${action}`).send({});
const webhook = (rawBody, headers) =>
  request(app)
    .post(`${API}/payments/webhook`)
    .set('content-type', 'application/json')
    .set(headers)
    .send(rawBody.toString('utf8'));

async function finishJob(ctx) {
  const id = ctx.booking.id;
  await act(ctx.worker, id, 'start');
  await act(ctx.worker, id, 'complete');
  return act(ctx.customer, id, 'confirm');
}

describe('starting a payment', () => {
  it('creates an order for the booking price, taken from the server, and marks the booking pending', async () => {
    const ctx = await assignedBooking(app);
    const res = await pay(ctx.customer, ctx.booking.id);
    expect(res.status).toBe(201);
    expect(res.body.data.order).toMatchObject({
      status: 'pending',
      amountPaisa: 500000,
      booking: ctx.booking.id,
    });
    expect(res.body.data.order.checkoutUrl).toMatch(/sandbox-pay/);
    expect((await Booking.findById(ctx.booking.id)).paymentStatus).toBe('pending');
    expect(await AuditLog.countDocuments({ action: 'payment.order.create' })).toBe(1);
  });

  it('ignores any amount the client sends', async () => {
    const ctx = await assignedBooking(app);
    const res = await ctx.customer.agent
      .post(`${API}/payments/orders`)
      .set('Idempotency-Key', newKey())
      .send({ bookingId: ctx.booking.id, amountPaisa: 1 });
    expect(res.status).toBe(422);
  });

  it('requires an Idempotency-Key', async () => {
    const ctx = await assignedBooking(app);
    const res = await ctx.customer.agent
      .post(`${API}/payments/orders`)
      .send({ bookingId: ctx.booking.id });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('a retry with the same key returns the same order instead of creating a second one', async () => {
    const ctx = await assignedBooking(app);
    const key = newKey();
    const a = await pay(ctx.customer, ctx.booking.id, key);
    const b = await pay(ctx.customer, ctx.booking.id, key);
    expect(b.status).toBe(200);
    expect(b.body.data.order.id).toBe(a.body.data.order.id);
    expect(await PaymentOrder.countDocuments()).toBe(1);
  });

  it('refuses a second payment while one is in progress', async () => {
    const ctx = await assignedBooking(app);
    await pay(ctx.customer, ctx.booking.id);
    const res = await pay(ctx.customer, ctx.booking.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
  });

  it("a customer cannot pay for someone else's booking; a worker cannot start payments", async () => {
    const ctx = await assignedBooking(app);
    const stranger = await customerWithAddress(app);
    expect((await pay(stranger, ctx.booking.id)).status).toBe(404);
    const asWorker = await ctx.worker.agent
      .post(`${API}/payments/orders`)
      .set('Idempotency-Key', newKey())
      .send({ bookingId: ctx.booking.id });
    expect(asWorker.status).toBe(403);
    expect((await ctx.customer.agent.get(`${API}/payments/orders`)).body.data.orders).toHaveLength(
      0,
    );
    expect((await stranger.agent.get(`${API}/payments/orders`)).body.data.orders).toHaveLength(0);
  });

  it('refuses to pay for a booking that is still open (no worker yet)', async () => {
    const { bookingWithQuote } = await import('../marketplaceHelpers.js');
    const ctx = await bookingWithQuote(app);
    const res = await pay(ctx.customer, ctx.booking.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BOOKING_NOT_PAYABLE');
  });
});

describe('gateway notifications', () => {
  it('a successful payment marks the order and booking paid, but pays the worker only after confirmation', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    const done = await sandboxComplete(ctx.customer, body.data.order.id);
    expect(done.body.data.order.status).toBe('paid');
    expect((await Booking.findById(ctx.booking.id)).paymentStatus).toBe('paid');
    expect(await WalletTransaction.countDocuments()).toBe(0); // held until the customer confirms

    const confirmed = await finishJob(ctx);
    expect(confirmed.status).toBe(200);
    const wallet = await Wallet.findOne({ user: ctx.worker.user.id });
    expect(wallet.balancePaisa).toBe(450000); // Rs. 5,000 minus 10% commission
    const commission = await Commission.findOne({ booking: ctx.booking.id });
    expect(commission).toMatchObject({
      commissionAmountPaisa: 50000,
      workerEarningPaisa: 450000,
      status: 'settled',
    });
    const w = await ctx.worker.agent.get(`${API}/wallet`);
    expect(w.body.data.wallet.balancePaisa).toBe(450000);
    expect(
      (await ctx.worker.agent.get(`${API}/wallet/transactions`)).body.data.transactions,
    ).toHaveLength(1);
  });

  it('paying AFTER the work is confirmed pays the worker at that moment', async () => {
    const ctx = await assignedBooking(app);
    await finishJob(ctx);
    expect((await Wallet.findOne({ user: ctx.worker.user.id }))?.balancePaisa ?? 0).toBe(0);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    await sandboxComplete(ctx.customer, body.data.order.id);
    expect((await Wallet.findOne({ user: ctx.worker.user.id })).balancePaisa).toBe(450000);
  });

  it('the worker is paid exactly once however often things are repeated', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    await sandboxComplete(ctx.customer, body.data.order.id);
    await sandboxComplete(ctx.customer, body.data.order.id);
    await finishJob(ctx);
    await act(ctx.customer, ctx.booking.id, 'confirm'); // second confirm is rejected
    expect((await Wallet.findOne({ user: ctx.worker.user.id })).balancePaisa).toBe(450000);
    expect(await Commission.countDocuments()).toBe(1);
    expect(await WalletTransaction.countDocuments()).toBe(1);
  });

  it('rejects a webhook with a bad signature and changes nothing', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    const order = await PaymentOrder.findById(body.data.order.id);
    const { rawBody } = sandboxGateway.buildSignedEvent({
      providerOrderId: order.providerOrderId,
      amountPaisa: 500000,
    });
    const res = await webhook(rawBody, { 'x-signature': 'b'.repeat(64) });
    expect(res.status).toBe(401);
    expect((await PaymentOrder.findById(order._id)).status).toBe('pending');
    expect(await PaymentTransaction.countDocuments()).toBe(0);
  });

  it('a replayed event is acknowledged but applied once', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    const order = await PaymentOrder.findById(body.data.order.id);
    const { rawBody, headers } = sandboxGateway.buildSignedEvent({
      providerOrderId: order.providerOrderId,
      amountPaisa: 500000,
      eventId: 'evt_replay_test_1',
    });
    expect((await webhook(rawBody, headers)).body.data.handled).toBe(true);
    expect((await webhook(rawBody, headers)).body.data.handled).toBe(false);
    expect(await PaymentTransaction.countDocuments()).toBe(1);
  });

  it('an amount that does not match the order never marks it paid', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    const order = await PaymentOrder.findById(body.data.order.id);
    const { rawBody, headers } = sandboxGateway.buildSignedEvent({
      providerOrderId: order.providerOrderId,
      amountPaisa: 100,
    });
    await webhook(rawBody, headers);
    expect((await PaymentOrder.findById(order._id)).status).toBe('pending');
    expect((await Booking.findById(ctx.booking.id)).paymentStatus).toBe('pending');
    const tx = await PaymentTransaction.findOne();
    expect(tx).toMatchObject({ status: 'failed', failureCode: 'AMOUNT_MISMATCH' });
  });

  it('a failed payment reopens the booking for another attempt', async () => {
    const ctx = await assignedBooking(app);
    const { body } = await pay(ctx.customer, ctx.booking.id);
    const failed = await sandboxComplete(ctx.customer, body.data.order.id, 'failure');
    expect(failed.body.data.order.status).toBe('failed');
    expect((await Booking.findById(ctx.booking.id)).paymentStatus).toBe('unpaid');
    expect((await pay(ctx.customer, ctx.booking.id)).status).toBe(201);
  });

  it('a duplicate payment for an already paid booking is kept and queued for a refund review', async () => {
    const ctx = await assignedBooking(app);
    const first = await pay(ctx.customer, ctx.booking.id);
    await sandboxComplete(ctx.customer, first.body.data.order.id);
    // a second order slips in (e.g. two tabs) and the gateway reports it paid too
    const second = await PaymentOrder.create({
      customer: ctx.customer.user.id,
      purpose: 'booking',
      booking: ctx.booking.id,
      amountPaisa: 500000,
      provider: 'sandbox',
      providerOrderId: 'sbx_second_order',
      status: 'pending',
      idempotencyKey: newKey(),
    });
    const { rawBody, headers } = sandboxGateway.buildSignedEvent({
      providerOrderId: 'sbx_second_order',
      amountPaisa: 500000,
    });
    await webhook(rawBody, headers);
    expect((await PaymentOrder.findById(second._id)).status).toBe('paid');
    expect(await Refund.countDocuments({ reason: 'duplicate_payment', status: 'requested' })).toBe(
      1,
    );
    expect(await Commission.countDocuments()).toBe(0); // still not completed
  });
});
