import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Address, Booking, User } from '../../src/models/index.js';
import { customerBody } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { makeApp } from '../authHelpers.js';
import {
  API,
  bookingPayload,
  createBooking,
  customerWithAddress,
  makeCategory,
  oid,
  readyWorker,
  registerAgentUnverified,
  sendQuote,
  verifiedAgent,
} from '../marketplaceHelpers.js';

const app = makeApp();

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

describe('creating a booking', () => {
  it('creates an open booking with a status history, a 7-day expiry and an address snapshot', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const res = await customer.agent
      .post(`${API}/bookings`)
      .send(bookingPayload(category._id, customer.addressId, { budgetPaisa: 800000 }));
    expect(res.status).toBe(201);
    const booking = res.body.data.booking;
    expect(booking).toMatchObject({
      status: 'open',
      mode: 'open',
      budgetPaisa: 800000,
      customer: customer.user.id,
    });
    expect(booking.bookingNumber).toMatch(/^BK-[0-9A-F]{10}$/);
    expect(booking.statusHistory).toHaveLength(1);
    expect(booking.address).toMatchObject({ line1: 'House 12, Street 4', area: 'DHA' });
    const days = (new Date(booking.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    // later edits to the saved address do not rewrite the booking
    await Address.updateOne({ _id: customer.addressId }, { $set: { line1: 'Moved elsewhere' } });
    expect((await Booking.findById(booking.id)).address.line1).toBe('House 12, Street 4');
  });

  it('requires a verified contact, a customer account and a login', async () => {
    const category = await makeCategory();
    const unverified = await registerAgentUnverified(app);
    const address = (
      await unverified.agent.post(`${API}/addresses`).send({ line1: 'House 1', area: 'DHA' })
    ).body.data.address;
    const attempt = await unverified.agent
      .post(`${API}/bookings`)
      .send(bookingPayload(category._id, address.id));
    expect(attempt.status).toBe(403);
    expect(attempt.body.code).toBe('VERIFICATION_REQUIRED');

    const worker = await readyWorker(app, [category]);
    expect(
      (await worker.agent.post(`${API}/bookings`).send(bookingPayload(category._id, address.id)))
        .status,
    ).toBe(403);
    expect(
      (await request(app).post(`${API}/bookings`).send(bookingPayload(category._id, address.id)))
        .status,
    ).toBe(401);
    expect(await Booking.countDocuments()).toBe(0);
  });

  it('rejects privileged or unknown fields (mass assignment)', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const other = await verifiedAgent(app, customerBody());
    for (const extra of [
      { customer: other.user.id },
      { status: 'completed' },
      { worker: oid },
      { paymentStatus: 'paid' },
      { pricing: { totalAmountPaisa: 1 } },
      { acceptedQuote: oid },
      { mode: 'emergency' },
      { expiresAt: '2099-01-01T00:00:00Z' },
    ]) {
      expect(
        (
          await customer.agent
            .post(`${API}/bookings`)
            .send({ ...bookingPayload(category._id, customer.addressId), ...extra })
        ).status,
      ).toBe(422);
    }
    expect(await Booking.countDocuments()).toBe(0);
  });

  it('validates fields and schedule', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const post = (over) =>
      customer.agent
        .post(`${API}/bookings`)
        .send(bookingPayload(category._id, customer.addressId, over));
    expect((await post({ title: 'ab' })).status).toBe(422);
    expect((await post({ description: 'too short' })).status).toBe(422);
    expect((await post({ title: '<script>x</script>' })).status).toBe(422);
    expect((await post({ budgetPaisa: 100.5 })).status).toBe(422);
    expect((await post({ budgetPaisa: -5 })).status).toBe(422);
    expect((await post({ scheduledFor: '2020-01-01T10:00:00Z' })).status).toBe(422);
    expect(
      (await post({ scheduledFor: new Date(Date.now() + 5 * 60_000).toISOString() })).status,
    ).toBe(422);
    expect((await post({ scheduledFor: 'tomorrow' })).status).toBe(422);
    expect(
      (await post({ scheduledFor: new Date(Date.now() + 3 * 86_400_000).toISOString() })).status,
    ).toBe(201);
  });

  it('checks category, service and address ownership', async () => {
    const category = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const inactive = await makeCategory('Retired', { isActive: false });
    const customer = await customerWithAddress(app);
    const other = await customerWithAddress(app);
    const post = (over, addressId = customer.addressId, cat = category) =>
      customer.agent.post(`${API}/bookings`).send(bookingPayload(cat._id, addressId, over));

    expect((await post({}, customer.addressId, inactive)).status).toBe(422);
    expect((await post({ categoryId: oid })).status).toBe(422);
    const foreign = await post({}, other.addressId); // someone else's address
    const missing = await post({}, oid);
    expect(foreign.status).toBe(422);
    expect(foreign.body.errors).toEqual(missing.body.errors); // identical: no way to probe other users' ids

    const { Service } = await import('../../src/models/index.js');
    const wrongService = await Service.create({
      category: plumber._id,
      name: 'Tap repair',
      slug: 'tap',
    });
    expect((await post({ serviceId: String(wrongService._id) })).status).toBe(422);
    const rightService = await Service.create({
      category: category._id,
      name: 'Fan fitting',
      slug: 'fan',
    });
    expect((await post({ serviceId: String(rightService._id) })).status).toBe(201);
  });

  it('a deleted address cannot be used', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    await customer.agent.delete(`${API}/addresses/${customer.addressId}`);
    expect(
      (
        await customer.agent
          .post(`${API}/bookings`)
          .send(bookingPayload(category._id, customer.addressId))
      ).status,
    ).toBe(422);
  });

  it('direct requests only go to listed, active workers who offer that category', async () => {
    const electrician = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    const good = await readyWorker(app, [electrician]);
    const wrongCategory = await readyWorker(app, [plumber], { fullName: 'Plumber Pete' });
    const suspended = await readyWorker(app, [electrician], { fullName: 'Suspended Sam' });
    await User.updateOne({ _id: suspended.user.id }, { $set: { status: 'suspended' } });

    const direct = (workerId) =>
      customer.agent
        .post(`${API}/bookings`)
        .send(bookingPayload(electrician._id, customer.addressId, { requestedWorkerId: workerId }));
    expect((await direct(wrongCategory.user.id)).status).toBe(422);
    expect((await direct(suspended.user.id)).status).toBe(422);
    expect((await direct(customer.user.id)).status).toBe(422); // a customer is not a worker
    const ok = await direct(good.user.id);
    expect(ok.status).toBe(201);
    expect(ok.body.data.booking).toMatchObject({ mode: 'direct', requestedWorker: good.user.id });
  });

  it('limits a customer to 20 open bookings', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const payload = bookingPayload(category._id, customer.addressId);
    await Booking.insertMany(
      Array.from({ length: 20 }, () => ({
        ...payload,
        customer: customer.user.id,
        category: category._id,
        address: { line1: 'x', area: 'DHA' },
        status: 'open',
      })),
    );
    const res = await customer.agent.post(`${API}/bookings`).send(payload);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BOOKING_LIMIT');
  });
});

describe('reading bookings', () => {
  it("lists only the caller's own bookings, filters by status, paginates", async () => {
    const category = await makeCategory();
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    const first = await createBooking(a, category, { title: 'First job' });
    await createBooking(a, category, { title: 'Second job' });
    await createBooking(b, category, { title: 'Not yours' });
    await Booking.updateOne({ _id: first.id }, { $set: { status: 'cancelled' } });

    const mine = await a.agent.get(`${API}/bookings`);
    expect(mine.body.data.bookings.map((x) => x.title).sort()).toEqual(['First job', 'Second job']);
    expect(mine.body.meta.total).toBe(2);
    expect(
      (await a.agent.get(`${API}/bookings?status=cancelled`)).body.data.bookings.map(
        (x) => x.title,
      ),
    ).toEqual(['First job']);
    expect((await a.agent.get(`${API}/bookings?limit=1&page=2`)).body.data.bookings).toHaveLength(
      1,
    );
    expect((await a.agent.get(`${API}/bookings?status=bogus`)).status).toBe(422);
  });

  it("another customer cannot read someone else's booking (404, same as a missing one)", async () => {
    const category = await makeCategory();
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    const booking = await createBooking(a, category);
    expect((await a.agent.get(`${API}/bookings/${booking.id}`)).status).toBe(200);
    const stranger = await b.agent.get(`${API}/bookings/${booking.id}`);
    const missing = await b.agent.get(`${API}/bookings/${oid}`);
    expect(stranger.status).toBe(404);
    expect(stranger.body.message).toBe(missing.body.message);
    expect((await request(app).get(`${API}/bookings/${booking.id}`)).status).toBe(401);
    expect((await a.agent.get(`${API}/bookings/not-an-id`)).status).toBe(422);
  });

  it('an unrelated worker cannot read a booking; a matching worker only gets the limited view', async () => {
    const electrician = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    const matching = await readyWorker(app, [electrician]);
    const other = await readyWorker(app, [plumber], { fullName: 'Plumber Pete' });
    const booking = await createBooking(customer, electrician);

    expect((await other.agent.get(`${API}/bookings/${booking.id}`)).status).toBe(404);
    const limited = (await matching.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking;
    expect(limited).toMatchObject({ title: 'Fix kitchen wiring' });
    expect(limited.address).toEqual({ area: 'DHA', city: 'Karachi' });
    for (const key of ['customer', 'sourceAddress', 'statusHistory', 'pricing', 'worker'])
      expect(limited).not.toHaveProperty(key);
    expect(JSON.stringify(limited)).not.toContain('House 12');
  });
});

describe("worker's job feed (/bookings/available)", () => {
  it('shows only matching jobs, never exact addresses or customer identity', async () => {
    const electrician = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [electrician]);
    await createBooking(customer, electrician, { title: 'Wiring job' });
    await createBooking(customer, plumber, { title: 'Leaking tap' });

    const feed = await worker.agent.get(`${API}/bookings/available`);
    expect(feed.status).toBe(200);
    expect(feed.body.data.bookings.map((b) => b.title)).toEqual(['Wiring job']);
    const text = JSON.stringify(feed.body);
    for (const secret of [
      'House 12',
      customer.user.id,
      'coordinates',
      customer.body.email,
      'sourceAddress',
    ])
      expect(text).not.toContain(secret);
    expect(feed.body.data.bookings[0]).toMatchObject({
      area: 'DHA',
      city: 'Karachi',
      quoteCount: 0,
      myQuote: null,
    });
  });

  it('respects service areas (case-insensitive) and shows quote counts and my own quote', async () => {
    const category = await makeCategory();
    const dha = await customerWithAddress(app, { area: 'DHA' });
    const gulshan = await customerWithAddress(app, { area: 'Gulshan' });
    const worker = await readyWorker(app, [category], { areas: ['dha'] });
    const rival = await readyWorker(app, [category], { areas: [], fullName: 'Rival Rafi' });
    const near = await createBooking(dha, category, { title: 'In my area' });
    await createBooking(gulshan, category, { title: 'Far away' });

    expect(
      (await worker.agent.get(`${API}/bookings/available`)).body.data.bookings.map((b) => b.title),
    ).toEqual(['In my area']);
    expect((await rival.agent.get(`${API}/bookings/available`)).body.data.bookings).toHaveLength(2); // no areas set = everywhere

    await sendQuote(rival, near.id, 450000);
    const mine = await sendQuote(worker, near.id, 500000);
    const item = (await worker.agent.get(`${API}/bookings/available`)).body.data.bookings[0];
    expect(item.quoteCount).toBe(2);
    expect(item.myQuote).toMatchObject({ id: mine.id, status: 'pending', amountPaisa: 500000 });
  });

  it('direct requests appear only for the requested worker; closed or expired bookings disappear', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const target = await readyWorker(app, [category], { fullName: 'Target Tariq' });
    const bystander = await readyWorker(app, [category], { fullName: 'Bystander Bob' });
    const direct = await createBooking(customer, category, {
      title: 'For Tariq',
      requestedWorkerId: target.user.id,
    });
    const open = await createBooking(customer, category, { title: 'For anyone' });

    const titles = async (w) =>
      (await w.agent.get(`${API}/bookings/available`)).body.data.bookings
        .map((b) => b.title)
        .sort();
    expect(await titles(target)).toEqual(['For Tariq', 'For anyone']);
    expect(await titles(bystander)).toEqual(['For anyone']);
    expect((await bystander.agent.get(`${API}/bookings/${direct.id}`)).status).toBe(404);

    await Booking.updateOne({ _id: open.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await titles(target)).toEqual(['For Tariq']);
    await Booking.updateOne({ _id: direct.id }, { $set: { status: 'cancelled' } });
    expect(await titles(target)).toEqual([]);
  });

  it('is for workers only; a worker with no categories sees nothing', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    await createBooking(customer, category);
    expect((await customer.agent.get(`${API}/bookings/available`)).status).toBe(403);
    expect((await request(app).get(`${API}/bookings/available`)).status).toBe(401);
    const newcomer = await verifiedAgent(app, (await import('../authHelpers.js')).workerBody());
    expect((await newcomer.agent.get(`${API}/bookings/available`)).body.data.bookings).toEqual([]);
  });
});
