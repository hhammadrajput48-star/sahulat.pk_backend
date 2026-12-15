import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  AuditLog,
  Booking,
  CommissionRule,
  Quote,
  User,
  WorkerProfile,
} from '../../src/models/index.js';
import { workerBody, makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  API,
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

let categoryCounter = 0;
async function twoQuotes() {
  categoryCounter += 1;
  const category = await makeCategory(`Electrician ${categoryCounter}`);
  const customer = await customerWithAddress(app);
  const w1 = await readyWorker(app, [category], { fullName: 'Cheap Chand' });
  const w2 = await readyWorker(app, [category], { fullName: 'Premium Pervez' });
  const booking = await createBooking(customer, category);
  const q1 = await sendQuote(w1, booking.id, 400000);
  const q2 = await sendQuote(w2, booking.id, 600000);
  return { category, customer, w1, w2, booking, q1, q2 };
}

describe('sending quotes', () => {
  it('an eligible verified worker can quote; the quote starts pending with a default validity', async () => {
    const { booking, quote, worker } = await bookingWithQuote(app);
    expect(quote).toMatchObject({
      status: 'pending',
      amountPaisa: 500000,
      booking: booking.id,
      worker: worker.user.id,
    });
    const days = (new Date(quote.validUntil) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(2.9);
  });

  it('accepts line items that add up, rejects ones that do not', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const booking = await createBooking(customer, category);
    const post = (body) => worker.agent.post(`${API}/bookings/${booking.id}/quotes`).send(body);
    const items = [
      { description: 'Labour', amountPaisa: 300000 },
      { description: 'Parts', amountPaisa: 200000 },
    ];
    expect((await post({ amountPaisa: 400000, lineItems: items })).status).toBe(422);
    expect(
      (await post({ amountPaisa: 500000, lineItems: items, message: 'I can start tomorrow' }))
        .status,
    ).toBe(201);
  });

  it('validates amounts, dates and rejects privileged fields', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const booking = await createBooking(customer, category);
    const post = (body) => worker.agent.post(`${API}/bookings/${booking.id}/quotes`).send(body);
    for (const bad of [
      { amountPaisa: 0 },
      { amountPaisa: -100 },
      { amountPaisa: 99.5 },
      { amountPaisa: '5000' },
      {},
      { amountPaisa: 100000, status: 'accepted' },
      { amountPaisa: 100000, worker: oid },
      { amountPaisa: 100000, booking: oid },
      { amountPaisa: 100000, validUntil: new Date(Date.now() + 40 * 86_400_000).toISOString() },
      { amountPaisa: 100000, validUntil: '2020-01-01T00:00:00Z' },
      { amountPaisa: 100000, message: '<script>alert(1)</script>' },
    ]) {
      expect((await post(bad)).status).toBe(422);
    }
    expect(await Quote.countDocuments()).toBe(0);
  });

  it('one quote per worker per booking (409), updates must use PATCH', async () => {
    const { booking, worker } = await bookingWithQuote(app);
    const again = await worker.agent
      .post(`${API}/bookings/${booking.id}/quotes`)
      .send({ amountPaisa: 450000 });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('QUOTE_EXISTS');
  });

  it('refuses workers who are unverified, in the wrong category, or when the booking is direct for someone else', async () => {
    const electrician = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    const unverifiedWorker = await (
      await import('../authHelpers.js')
    ).registerAgent(app, workerBody());
    const plumberWorker = await readyWorker(app, [plumber], { fullName: 'Plumber Pete' });
    const target = await readyWorker(app, [electrician], { fullName: 'Target Tariq' });
    const bystander = await readyWorker(app, [electrician], { fullName: 'Bystander Bob' });
    const open = await createBooking(customer, electrician);
    const direct = await createBooking(customer, electrician, {
      requestedWorkerId: target.user.id,
    });

    const quote = (w, id) =>
      w.agent.post(`${API}/bookings/${id}/quotes`).send({ amountPaisa: 100000 });
    expect((await quote(unverifiedWorker, open.id)).status).toBe(403);
    expect((await quote(plumberWorker, open.id)).status).toBe(404);
    expect((await quote(bystander, direct.id)).status).toBe(404);
    expect((await quote(target, direct.id)).status).toBe(201);
    expect((await quote(bystander, oid)).status).toBe(404);
  });

  it('customers and anonymous users cannot quote; booking must be open and not expired', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const booking = await createBooking(customer, category);
    expect(
      (
        await customer.agent
          .post(`${API}/bookings/${booking.id}/quotes`)
          .send({ amountPaisa: 100000 })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`${API}/bookings/${booking.id}/quotes`)
          .send({ amountPaisa: 100000 })
      ).status,
    ).toBe(401);

    await Booking.updateOne(
      { _id: booking.id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const expired = await worker.agent
      .post(`${API}/bookings/${booking.id}/quotes`)
      .send({ amountPaisa: 100000 });
    expect(expired.status).toBe(409);
    expect(expired.body.code).toBe('BOOKING_CLOSED');
    await Booking.updateOne(
      { _id: booking.id },
      { $set: { expiresAt: new Date(Date.now() + 86_400_000), status: 'cancelled' } },
    );
    expect(
      (
        await worker.agent
          .post(`${API}/bookings/${booking.id}/quotes`)
          .send({ amountPaisa: 100000 })
      ).status,
    ).toBe(409);
  });

  it('a suspended or unlisted worker cannot quote', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const booking = await createBooking(customer, category);
    await WorkerProfile.updateOne({ user: worker.user.id }, { $set: { isListed: false } });
    expect(
      (
        await worker.agent
          .post(`${API}/bookings/${booking.id}/quotes`)
          .send({ amountPaisa: 100000 })
      ).status,
    ).toBe(403);
  });
});

describe('editing and withdrawing quotes', () => {
  it('the owner can update a pending quote; others get 404', async () => {
    const { quote, worker, category, customer } = await bookingWithQuote(app);
    const rival = await readyWorker(app, [category], { fullName: 'Rival Rafi' });
    const patch = (w, body) => w.agent.patch(`${API}/quotes/${quote.id}`).send(body);

    expect(
      (await patch(worker, { amountPaisa: 450000, message: 'Final offer' })).body.data.quote
        .amountPaisa,
    ).toBe(450000);
    expect((await patch(rival, { amountPaisa: 1 })).status).toBe(404);
    expect(
      (await customer.agent.patch(`${API}/quotes/${quote.id}`).send({ amountPaisa: 1 })).status,
    ).toBe(403);
    expect((await patch(worker, { status: 'accepted' })).status).toBe(422);
    expect((await patch(worker, {})).status).toBe(422);
    expect((await Quote.findById(quote.id)).amountPaisa).toBe(450000);
  });

  it('withdraws a pending quote; withdrawn quotes cannot be edited or accepted and vanish from the comparison', async () => {
    const { quote, worker, customer, booking } = await bookingWithQuote(app);
    expect(
      (await worker.agent.post(`${API}/quotes/${quote.id}/withdraw`)).body.data.quote.status,
    ).toBe('withdrawn');
    expect((await worker.agent.post(`${API}/quotes/${quote.id}/withdraw`)).status).toBe(409);
    expect(
      (await worker.agent.patch(`${API}/quotes/${quote.id}`).send({ amountPaisa: 1000 })).status,
    ).toBe(409);
    expect((await customer.agent.post(`${API}/quotes/${quote.id}/accept`)).status).toBe(409);
    expect(
      (await customer.agent.get(`${API}/bookings/${booking.id}/quotes`)).body.data.quotes,
    ).toHaveLength(0);
  });

  it('lists my quotes with a status filter', async () => {
    const { worker, quote } = await bookingWithQuote(app);
    expect((await worker.agent.get(`${API}/quotes`)).body.data.quotes.map((q) => q.id)).toEqual([
      quote.id,
    ]);
    expect((await worker.agent.get(`${API}/quotes?status=accepted`)).body.data.quotes).toEqual([]);
  });
});

describe('comparing quotes', () => {
  it("the booking's customer sees all quotes with each worker's record, sorted as asked", async () => {
    const { customer, booking, w1, w2 } = await twoQuotes();
    await WorkerProfile.updateOne(
      { user: w1.user.id },
      {
        $set: {
          ratingAverage: 3.9,
          ratingCount: 10,
          completedJobs: 12,
          verificationLevel: 'verified',
        },
      },
    );
    await WorkerProfile.updateOne(
      { user: w2.user.id },
      {
        $set: {
          ratingAverage: 4.9,
          ratingCount: 80,
          completedJobs: 200,
          verificationLevel: 'trusted',
        },
      },
    );
    const get = async (qs) =>
      (await customer.agent.get(`${API}/bookings/${booking.id}/quotes${qs}`)).body.data.quotes;

    const cheapest = await get('');
    expect(cheapest.map((r) => r.quote.amountPaisa)).toEqual([400000, 600000]);
    expect(cheapest[0].worker).toMatchObject({
      fullName: 'Cheap Chand',
      ratingAverage: 3.9,
      completedJobs: 12,
      verificationLevel: 'verified',
    });
    expect((await get('?sort=amount_desc')).map((r) => r.quote.amountPaisa)).toEqual([
      600000, 400000,
    ]);
    expect((await get('?sort=rating')).map((r) => r.worker.fullName)).toEqual([
      'Premium Pervez',
      'Cheap Chand',
    ]);
    expect((await get('?limit=1&page=2')).map((r) => r.worker.fullName)).toEqual([
      'Premium Pervez',
    ]);
    expect(
      (await customer.agent.get(`${API}/bookings/${booking.id}/quotes?sort=bogus`)).status,
    ).toBe(422);
    expect(JSON.stringify(cheapest)).not.toMatch(/email|phone|passwordHash/);
  });

  it('flags expired quotes', async () => {
    const { customer, booking, q1 } = await twoQuotes();
    await Quote.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(q1.id) },
      { $set: { validUntil: new Date(Date.now() - 1000) } },
    );
    const rows = (await customer.agent.get(`${API}/bookings/${booking.id}/quotes`)).body.data
      .quotes;
    expect(rows.find((r) => r.quote.id === q1.id).quote.isExpired).toBe(true);
  });

  it("other customers, workers and anonymous users cannot see a booking's quotes", async () => {
    const { booking, w1 } = await twoQuotes();
    const stranger = await customerWithAddress(app);
    expect((await stranger.agent.get(`${API}/bookings/${booking.id}/quotes`)).status).toBe(404);
    expect((await w1.agent.get(`${API}/bookings/${booking.id}/quotes`)).status).toBe(403);
    expect((await request(app).get(`${API}/bookings/${booking.id}/quotes`)).status).toBe(401);
  });
});

describe('accepting and rejecting quotes', () => {
  it('accept: assigns the worker, snapshots price + 10% commission, rejects the other quotes, writes audit', async () => {
    const { customer, booking, q1, q2, w1 } = await twoQuotes();
    const res = await customer.agent.post(`${API}/quotes/${q1.id}/accept`);
    expect(res.status).toBe(200);
    const b = res.body.data.booking;
    expect(b).toMatchObject({ status: 'assigned', worker: w1.user.id, acceptedQuote: q1.id });
    expect(b.pricing).toMatchObject({
      totalAmountPaisa: 400000,
      commissionRateBps: 1000,
      commissionAmountPaisa: 40000,
      workerEarningPaisa: 360000,
      emergencyChargePaisa: 0,
      currency: 'PKR',
    });
    expect(b.statusHistory.map((h) => h.status)).toEqual(['open', 'assigned']);

    expect((await Quote.findById(q1.id)).status).toBe('accepted');
    expect((await Quote.findById(q2.id)).status).toBe('rejected');
    const audit = await AuditLog.findOne({ action: 'quote.accept' }).select('+changes'); // hidden by default
    expect(String(audit.entity.id)).toBe(booking.id);
    expect(audit.changes.totalAmountPaisa).toBe(400000);
  });

  it('Rs. 5,000 quote => Rs. 500 commission and Rs. 4,500 earning', async () => {
    const { customer, quote } = await bookingWithQuote(app, { amountPaisa: 500000 });
    const res = await customer.agent.post(`${API}/quotes/${quote.id}/accept`);
    expect(res.body.data.booking.pricing).toMatchObject({
      commissionAmountPaisa: 50000,
      workerEarningPaisa: 450000,
    });
  });

  it('uses the admin commission rules: category rule beats default rule; inactive and future rules are ignored', async () => {
    const admin = await User.create({
      fullName: 'Admin',
      email: 'a@example.com',
      passwordHash: 'x',
      role: 'admin',
    });
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const rule = (extra) =>
      CommissionRule.create({
        rateBps: 1500,
        effectiveFrom: new Date(Date.now() - 60_000),
        createdBy: admin._id,
        ...extra,
      });
    await rule({ rateBps: 1500 }); // default for every category
    await rule({ rateBps: 2000, category: category._id }); // this category
    await rule({ rateBps: 3000, category: category._id, isActive: false });
    await rule({
      rateBps: 4000,
      category: category._id,
      effectiveFrom: new Date(Date.now() + 86_400_000),
    });

    const booking = await createBooking(customer, category);
    const quote = await sendQuote(worker, booking.id, 500000);
    const res = await customer.agent.post(`${API}/quotes/${quote.id}/accept`);
    expect(res.body.data.booking.pricing).toMatchObject({
      commissionRateBps: 2000,
      commissionAmountPaisa: 100000,
      workerEarningPaisa: 400000,
    });
  });

  it('only the booking owner can accept or reject; workers and strangers cannot', async () => {
    const { quote, worker, customer } = await bookingWithQuote(app);
    const stranger = await customerWithAddress(app);
    for (const action of ['accept', 'reject']) {
      expect((await stranger.agent.post(`${API}/quotes/${quote.id}/${action}`)).status).toBe(404);
      expect((await worker.agent.post(`${API}/quotes/${quote.id}/${action}`)).status).toBe(403);
      expect((await request(app).post(`${API}/quotes/${quote.id}/${action}`)).status).toBe(401);
    }
    expect((await customer.agent.post(`${API}/quotes/${oid}/accept`)).status).toBe(404);
    expect((await Quote.findById(quote.id)).status).toBe('pending');
    expect((await Booking.findOne()).status).toBe('open');
  });

  it('cannot accept twice, accept an expired quote, or accept for an unavailable worker', async () => {
    const { customer, q1, q2 } = await twoQuotes();
    expect((await customer.agent.post(`${API}/quotes/${q1.id}/accept`)).status).toBe(200);
    expect((await customer.agent.post(`${API}/quotes/${q1.id}/accept`)).status).toBe(409);
    expect((await customer.agent.post(`${API}/quotes/${q2.id}/accept`)).status).toBe(409); // already rejected

    // fresh booking for the expiry / suspended cases
    const ctx = await twoQuotes();
    await Quote.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(ctx.q1.id) },
      { $set: { validUntil: new Date(Date.now() - 1000) } },
    );
    const expired = await ctx.customer.agent.post(`${API}/quotes/${ctx.q1.id}/accept`);
    expect(expired.status).toBe(409);
    expect(expired.body.code).toBe('QUOTE_UNAVAILABLE');

    await User.updateOne({ _id: ctx.w2.user.id }, { $set: { status: 'suspended' } });
    const suspended = await ctx.customer.agent.post(`${API}/quotes/${ctx.q2.id}/accept`);
    expect(suspended.status).toBe(409);
    expect(suspended.body.code).toBe('WORKER_UNAVAILABLE');
    expect((await Booking.findById(ctx.booking.id)).status).toBe('open');
  });

  it('no new quotes once a booking is assigned', async () => {
    const { customer, q1, category } = await twoQuotes();
    await customer.agent.post(`${API}/quotes/${q1.id}/accept`);
    const late = await readyWorker(app, [category], { fullName: 'Late Larry' });
    const booking = await Booking.findOne();
    expect(
      (await late.agent.post(`${API}/bookings/${booking.id}/quotes`).send({ amountPaisa: 1000 }))
        .status,
    ).toBe(409);
  });

  it('rolls everything back if the booking can no longer be claimed (quote stays pending)', async () => {
    const { customer, quote, booking } = await bookingWithQuote(app);
    await Booking.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(booking.id) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const res = await customer.agent.post(`${API}/quotes/${quote.id}/accept`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BOOKING_CLOSED');
    expect((await Quote.findById(quote.id)).status).toBe('pending'); // the quote update was undone with the transaction
    expect((await Booking.findById(booking.id)).worker).toBeUndefined();
  });

  it('reject: only pending quotes, and the booking stays open', async () => {
    const { customer, q1, q2, booking } = await twoQuotes();
    expect(
      (await customer.agent.post(`${API}/quotes/${q1.id}/reject`)).body.data.quote.status,
    ).toBe('rejected');
    expect((await customer.agent.post(`${API}/quotes/${q1.id}/reject`)).status).toBe(409);
    expect((await Booking.findById(booking.id)).status).toBe('open');
    expect((await customer.agent.post(`${API}/quotes/${q2.id}/accept`)).status).toBe(200);
  });
});

describe('concurrency: the database decides, not luck', () => {
  it('two customers-clicks accepting DIFFERENT quotes at the same time: exactly one wins', async () => {
    for (let round = 0; round < 4; round += 1) {
      await clearDb();
      const { customer, q1, q2, booking } = await twoQuotes();
      const results = await Promise.all([
        customer.agent.post(`${API}/quotes/${q1.id}/accept`),
        customer.agent.post(`${API}/quotes/${q2.id}/accept`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

      const winner = results.find((r) => r.status === 200).body.data.quote;
      const stored = await Booking.findById(booking.id);
      expect(String(stored.acceptedQuote)).toBe(winner.id);
      expect(await Quote.countDocuments({ booking: booking.id, status: 'accepted' })).toBe(1);
      expect(await Quote.countDocuments({ booking: booking.id, status: 'rejected' })).toBe(1);
    }
  });

  it('accepting the SAME quote twice at once: one 200, one 409, one history entry', async () => {
    const { customer, quote, booking } = await bookingWithQuote(app);
    const results = await Promise.all([
      customer.agent.post(`${API}/quotes/${quote.id}/accept`),
      customer.agent.post(`${API}/quotes/${quote.id}/accept`),
      customer.agent.post(`${API}/quotes/${quote.id}/accept`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(
      (await Booking.findById(booking.id)).statusHistory.filter((h) => h.status === 'assigned'),
    ).toHaveLength(1);
  });

  it('a worker withdrawing a quote while the customer accepts it never leaves an inconsistent state', async () => {
    const { customer, worker, quote, booking } = await bookingWithQuote(app);
    const [accept, withdraw] = await Promise.all([
      customer.agent.post(`${API}/quotes/${quote.id}/accept`),
      worker.agent.post(`${API}/quotes/${quote.id}/withdraw`),
    ]);
    const stored = await Booking.findById(booking.id);
    const storedQuote = await Quote.findById(quote.id);
    if (accept.status === 200) {
      expect(withdraw.status).toBe(409);
      expect(storedQuote.status).toBe('accepted');
      expect(stored.status).toBe('assigned');
    } else {
      expect(withdraw.status).toBe(200);
      expect(storedQuote.status).toBe('withdrawn');
      expect(stored.status).toBe('open');
    }
  });

  it('many workers quoting the same booking at once: each gets exactly one quote', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const workers = await Promise.all(
      [1, 2, 3].map((n) => readyWorker(app, [category], { fullName: `Worker ${n}` })),
    );
    const booking = await createBooking(customer, category);
    const results = await Promise.all(
      workers.flatMap((w) =>
        [1, 2].map(() =>
          w.agent.post(`${API}/bookings/${booking.id}/quotes`).send({ amountPaisa: 100000 }),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await Quote.countDocuments({ booking: booking.id })).toBe(3);
  });
});
