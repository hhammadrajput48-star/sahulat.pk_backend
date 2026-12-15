import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog, Booking, Quote, WorkerProfile } from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  API,
  adminAgent,
  assignedBooking,
  bookingWithQuote,
  createBooking,
  customerWithAddress,
  makeCategory,
  oid,
  readyWorker,
  sendQuote,
} from '../marketplaceHelpers.js';

const app = makeApp();

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const post = (who, id, action, body) =>
  who.agent.post(`${API}/bookings/${id}/${action}`).send(body ?? {});

describe('the job from start to finish', () => {
  it('assigned -> in_progress -> awaiting_confirmation -> completed, with a full history', async () => {
    const { customer, worker, booking } = await assignedBooking(app);
    const id = booking.id;

    const started = await post(worker, id, 'start');
    expect(started.body.data.booking.status).toBe('in_progress');
    expect(started.body.data.booking.startedAt).toBeTruthy();

    await post(worker, id, 'progress', { note: 'Old wiring removed', percent: 40 });
    const progressed = await post(worker, id, 'progress', { note: 'New wiring done', percent: 90 });
    expect(progressed.body.data.booking.progressUpdates.map((p) => p.percent)).toEqual([40, 90]);

    const finished = await post(worker, id, 'complete');
    expect(finished.body.data.booking.status).toBe('awaiting_confirmation');

    expect((await WorkerProfile.findOne({ user: worker.user.id })).completedJobs).toBe(0); // not before the customer confirms
    const confirmed = await post(customer, id, 'confirm');
    expect(confirmed.body.data.booking.status).toBe('completed');
    expect(confirmed.body.data.booking.completedAt).toBeTruthy();
    expect((await WorkerProfile.findOne({ user: worker.user.id })).completedJobs).toBe(1);

    const history = (await Booking.findById(id)).statusHistory.map((h) => h.status);
    expect(history).toEqual([
      'open',
      'assigned',
      'in_progress',
      'awaiting_confirmation',
      'completed',
    ]);
    expect(await AuditLog.countDocuments({ action: 'booking.confirm' })).toBe(1);
  });

  it('the assigned worker sees the exact address; progress notes are validated', async () => {
    const { worker, booking } = await assignedBooking(app);
    const view = (await worker.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking;
    expect(view.address.line1).toBe('House 12, Street 4');
    expect(view).not.toHaveProperty('sourceAddress');
    expect((await worker.agent.get(`${API}/bookings`)).body.data.bookings.map((b) => b.id)).toEqual(
      [booking.id],
    );

    await post(worker, booking.id, 'start');
    for (const bad of [
      {},
      { note: '' },
      { note: 'ok', percent: 101 },
      { note: 'ok', percent: 5.5 },
      { note: '<b>x</b>' },
      { note: 'ok', by: oid },
    ]) {
      expect((await post(worker, booking.id, 'progress', bad)).status).toBe(422);
    }
  });
});

describe('who may do what, and when', () => {
  it('only the assigned worker can run the job; customers cannot', async () => {
    const { customer, booking, category } = await assignedBooking(app);
    const otherWorker = await readyWorker(app, [category], { fullName: 'Other Omar' });
    for (const action of ['start', 'progress', 'complete', 'withdraw']) {
      const body = action === 'progress' ? { note: 'hello' } : {};
      expect((await post(customer, booking.id, action, body)).status).toBe(403);
      expect((await post(otherWorker, booking.id, action, body)).status).toBe(404);
    }
    expect((await Booking.findById(booking.id)).status).toBe('assigned');
  });

  it('only the booking customer can cancel, confirm or dispute; workers and strangers cannot', async () => {
    const { worker, booking } = await assignedBooking(app);
    const stranger = await customerWithAddress(app);
    await post(worker, booking.id, 'start');
    await post(worker, booking.id, 'complete');
    for (const [action, body] of [
      ['cancel', {}],
      ['confirm', {}],
      ['dispute', { reason: 'It was not done properly' }],
    ]) {
      expect((await post(worker, booking.id, action, body)).status).toBe(403);
      expect((await post(stranger, booking.id, action, body)).status).toBe(404);
    }
    expect((await Booking.findById(booking.id)).status).toBe('awaiting_confirmation');
  });

  it('steps cannot be skipped or repeated (409 INVALID_STATE)', async () => {
    const { customer, worker, booking } = await assignedBooking(app);
    const id = booking.id;
    for (const attempt of [
      () => post(worker, id, 'complete'), // not started
      () => post(worker, id, 'progress', { note: 'early' }),
      () => post(customer, id, 'confirm'), // not finished
      () => post(customer, id, 'dispute', { reason: 'Not started yet at all' }),
    ]) {
      const res = await attempt();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE');
    }
    expect((await post(worker, id, 'start')).status).toBe(200);
    expect((await post(worker, id, 'start')).status).toBe(409);
    expect((await post(customer, id, 'cancel')).status).toBe(409); // too late to cancel once work began
    await post(worker, id, 'complete');
    expect((await post(worker, id, 'complete')).status).toBe(409);
    await post(customer, id, 'confirm');
    expect((await post(customer, id, 'confirm')).status).toBe(409);
    expect((await post(worker, id, 'progress', { note: 'after the end' })).status).toBe(409);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).completedJobs).toBe(1); // counted once
  });

  it('open (unassigned) bookings cannot be started by anyone', async () => {
    const { worker, booking } = await bookingWithQuote(app);
    expect((await post(worker, booking.id, 'start')).status).toBe(404); // worker is not assigned
  });
});

describe('cancelling', () => {
  it('cancelling an open booking rejects its pending quotes', async () => {
    const { customer, booking, quote } = await bookingWithQuote(app);
    const res = await post(customer, booking.id, 'cancel', { reason: 'Fixed it myself' });
    expect(res.body.data.booking).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Fixed it myself',
    });
    expect((await Quote.findById(quote.id)).status).toBe('rejected');
    expect(await AuditLog.countDocuments({ action: 'booking.cancel' })).toBe(1);
  });

  it('cancelling an assigned booking works before work starts', async () => {
    const { customer, booking } = await assignedBooking(app);
    expect((await post(customer, booking.id, 'cancel')).body.data.booking.status).toBe('cancelled');
    expect((await post(customer, booking.id, 'cancel')).status).toBe(409);
  });

  it('a paid booking cannot be cancelled here: it must go through the refund process', async () => {
    const { customer, booking } = await assignedBooking(app);
    await Booking.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(booking.id) },
      { $set: { paymentStatus: 'paid' } },
    );
    expect((await post(customer, booking.id, 'cancel')).status).toBe(409);
    expect((await Booking.findById(booking.id)).status).toBe('assigned');
  });
});

describe('a worker withdrawing from an accepted job', () => {
  it('re-opens the booking, clears the assignment and price, and the customer can pick another quote', async () => {
    const { customer, worker, booking, category } = await assignedBooking(app);
    const second = await readyWorker(app, [category], { fullName: 'Second Sami' });

    const res = await post(worker, booking.id, 'withdraw', { reason: 'Family emergency' });
    expect(res.status).toBe(200);
    const stored = await Booking.findById(booking.id);
    expect(stored.status).toBe('open');
    expect(stored.worker).toBeUndefined();
    expect(stored.acceptedQuote).toBeUndefined();
    expect(stored.pricing?.totalAmountPaisa).toBeUndefined();
    expect(stored.statusHistory.at(-1).note).toContain('Family emergency');
    expect((await Quote.findOne({ booking: booking.id, worker: worker.user.id })).status).toBe(
      'withdrawn',
    );
    expect(await AuditLog.countDocuments({ action: 'booking.worker_withdraw' })).toBe(1);

    // the withdrawn worker cannot simply quote again; a new worker can, and the customer re-assigns
    expect(
      (
        await worker.agent
          .post(`${API}/bookings/${booking.id}/quotes`)
          .send({ amountPaisa: 100000 })
      ).body.code,
    ).toBe('QUOTE_EXISTS');
    const fresh = await sendQuote(second, booking.id, 550000);
    const accepted = await customer.agent.post(`${API}/quotes/${fresh.id}/accept`);
    expect(accepted.body.data.booking).toMatchObject({
      status: 'assigned',
      worker: second.user.id,
    });
    expect(accepted.body.data.booking.pricing.totalAmountPaisa).toBe(550000);
  });

  it('is not possible once work has started', async () => {
    const { worker, booking } = await assignedBooking(app);
    await post(worker, booking.id, 'start');
    expect((await post(worker, booking.id, 'withdraw')).status).toBe(409);
  });
});

describe('disputes', () => {
  it('the customer can open a dispute while work is in progress or awaiting confirmation', async () => {
    const { customer, worker, booking } = await assignedBooking(app);
    await post(worker, booking.id, 'start');
    expect((await post(customer, booking.id, 'dispute', { reason: 'short' })).status).toBe(422);
    const res = await post(customer, booking.id, 'dispute', {
      reason: 'The worker left and did not finish',
    });
    expect(res.body.data.booking.status).toBe('disputed');
    expect(await AuditLog.countDocuments({ action: 'booking.dispute' })).toBe(1);
    expect((await post(worker, booking.id, 'complete')).status).toBe(409); // frozen until an admin decides
  });
});

describe('concurrency on state changes', () => {
  it('cancel and start at the same moment: exactly one succeeds, state stays consistent', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clearDb();
      const { customer, worker, booking } = await assignedBooking(app);
      const [cancel, start] = await Promise.all([
        post(customer, booking.id, 'cancel'),
        post(worker, booking.id, 'start'),
      ]);
      expect([cancel.status, start.status].sort()).toEqual([200, 409]);
      const status = (await Booking.findById(booking.id)).status;
      expect(status).toBe(cancel.status === 200 ? 'cancelled' : 'in_progress');
    }
  });

  it('two confirmations at once count the completed job exactly once', async () => {
    const { customer, worker, booking } = await assignedBooking(app);
    await post(worker, booking.id, 'start');
    await post(worker, booking.id, 'complete');
    const results = await Promise.all([
      post(customer, booking.id, 'confirm'),
      post(customer, booking.id, 'confirm'),
      post(customer, booking.id, 'confirm'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).completedJobs).toBe(1);
  });
});

describe('admin booking monitoring', () => {
  it('an admin with bookings.manage can list and inspect every booking; nobody else can', async () => {
    const category = await makeCategory();
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    const first = await createBooking(a, category, { title: 'Customer A job' });
    await createBooking(b, category, { title: 'Customer B job' });
    const admin = await adminAgent(app, ['bookings.manage']);

    const list = await admin.get(`${API}/admin/bookings`);
    expect(list.body.data.bookings.map((x) => x.title).sort()).toEqual([
      'Customer A job',
      'Customer B job',
    ]);
    expect((await admin.get(`${API}/admin/bookings?status=cancelled`)).body.data.bookings).toEqual(
      [],
    );
    expect(
      (await admin.get(`${API}/admin/bookings/${first.id}`)).body.data.booking.address.line1,
    ).toBe('House 12, Street 4');
    expect((await admin.get(`${API}/admin/bookings/${oid}`)).status).toBe(404);
    expect((await a.agent.get(`${API}/admin/bookings`)).status).toBe(403);
    expect((await request(app).get(`${API}/admin/bookings`)).status).toBe(401);
  });
});
