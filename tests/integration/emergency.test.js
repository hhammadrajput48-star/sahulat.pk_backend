import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Booking, EmergencyRequest, WorkerProfile } from '../../src/models/index.js';
import { processDispatch } from '../../src/modules/emergency/emergency.dispatch.js';
import { customerBody } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { API, customerWithAddress, makeCategory, oid } from '../marketplaceHelpers.js';
import {
  emergencyCategory,
  emergencyWorker,
  jobsOf,
  makeEmergencyApp,
  requestEmergency,
  runDispatchJobs,
} from '../emergencyHelpers.js';

const { app, scheduler } = makeEmergencyApp();

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(async () => {
  await clearDb();
  scheduler.reset();
});

const stored = (id) => EmergencyRequest.findById(id);

describe('creating an emergency request', () => {
  it('stores the request, the transparent charges and the search settings, and starts the dispatch', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const res = await requestEmergency(customer, category);
    expect(res.status).toBe(201);
    const r = res.body.data.request;
    expect(r).toMatchObject({
      status: 'searching',
      description: 'Gas leak smell in the kitchen, need help now',
      charges: { visitFeePaisa: 50000, emergencySurchargePaisa: 50000, totalPaisa: 100000 },
      dispatch: { attempts: 0, currentRadiusKm: 5, workerTimeoutSeconds: 60 },
      candidatesNotified: 0,
    });
    expect(r.address.location.coordinates).toEqual([67.05, 24.82]);
    for (const hidden of ['candidates', 'activeKey', 'idempotencyKey'])
      expect(r).not.toHaveProperty(hidden);
    expect(r).not.toHaveProperty('eta'); // never shown until it is reliable

    expect((await stored(r.id)).activeKey).toBe(`${customer.user.id}:${category._id}`);
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(1);
    expect(jobsOf(scheduler, 'dispatch')[0].data).toMatchObject({
      requestId: r.id,
      round: 0,
      attempt: 1,
    });
  });

  it('is refused for unsuitable categories, other peoples addresses and missing locations', async () => {
    const category = await emergencyCategory();
    const noEmergency = await makeCategory('Painter Only', { supportsEmergency: false });
    const inactive = await makeCategory('Closed One', { supportsEmergency: true, isActive: false });
    const customer = await customerWithAddress(app);
    const other = await customerWithAddress(app);
    const noLocation = (
      await customer.agent.post(`${API}/addresses`).send({ line1: 'Flat 3', area: 'DHA' })
    ).body.data.address;

    expect((await requestEmergency(customer, noEmergency)).status).toBe(422);
    expect((await requestEmergency(customer, inactive)).status).toBe(422);
    expect(
      (await requestEmergency(customer, category, { addressId: other.addressId })).status,
    ).toBe(422);
    expect((await requestEmergency(customer, category, { addressId: oid })).status).toBe(422);
    expect((await requestEmergency(customer, category, { addressId: noLocation.id })).status).toBe(
      422,
    );
    // the customer confirming their position fixes a missing location
    const confirmed = await requestEmergency(customer, category, {
      addressId: noLocation.id,
      location: { longitude: 67.1, latitude: 24.9 },
    });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.data.request.address.location.coordinates).toEqual([67.1, 24.9]);
    expect(await EmergencyRequest.countDocuments()).toBe(1);
  });

  it('validates input and refuses privileged fields', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    for (const over of [
      { description: 'short' },
      { description: '<script>x</script> gas leak!' },
      { location: { longitude: 500, latitude: 1 } },
      { status: 'assigned' },
      { charges: { totalPaisa: 1 } },
      { customer: oid },
      { assignedWorker: oid },
      { activeKey: 'x' },
    ]) {
      expect((await requestEmergency(customer, category, over)).status).toBe(422);
    }
    expect(
      (await requestEmergency(customer, category, {}, { 'Idempotency-Key': 'short' })).status,
    ).toBe(422);
    expect(
      (
        await requestEmergency(
          customer,
          category,
          {},
          { 'Idempotency-Key': 'has spaces and ! chars' },
        )
      ).status,
    ).toBe(422);
    expect(await EmergencyRequest.countDocuments()).toBe(0);
  });

  it('is for verified customers only', async () => {
    const category = await emergencyCategory();
    const worker = await emergencyWorker(app, category);
    const unverified = await (await import('../authHelpers.js')).registerAgent(app, customerBody());
    const address = (
      await unverified.agent
        .post(`${API}/addresses`)
        .send({ line1: 'Flat 3', area: 'DHA', location: { longitude: 67.05, latitude: 24.82 } })
    ).body.data.address;
    const body = {
      categoryId: String(category._id),
      addressId: address.id,
      description: 'Gas leak smell in the kitchen',
    };
    expect((await unverified.agent.post(`${API}/emergency`).send(body)).body.code).toBe(
      'VERIFICATION_REQUIRED',
    );
    expect((await worker.agent.post(`${API}/emergency`).send(body)).status).toBe(403);
    expect((await request(app).post(`${API}/emergency`).send(body)).status).toBe(401);
  });

  it('prevents duplicate active requests and replays the same Idempotency-Key', async () => {
    const category = await emergencyCategory();
    const other = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const first = await requestEmergency(
      customer,
      category,
      {},
      { 'Idempotency-Key': 'key-for-first-0001' },
    );
    expect(first.status).toBe(201);

    const replay = await requestEmergency(
      customer,
      category,
      {},
      { 'Idempotency-Key': 'key-for-first-0001' },
    ); // e.g. a double tap / retry
    expect(replay.status).toBe(200);
    expect(replay.body.data.request.id).toBe(first.body.data.request.id);

    const duplicate = await requestEmergency(
      customer,
      category,
      {},
      { 'Idempotency-Key': 'another-key-0002' },
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('EMERGENCY_ACTIVE');
    expect((await requestEmergency(customer, category)).status).toBe(409); // no key at all
    expect((await requestEmergency(customer, other)).status).toBe(201); // a different service is fine

    expect(await EmergencyRequest.countDocuments()).toBe(2);
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(2); // the replay did not queue a second dispatch
  });

  it('allows a new request once the previous one has ended', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const first = (await requestEmergency(customer, category)).body.data.request;
    expect((await customer.agent.post(`${API}/emergency/${first.id}/cancel`).send({})).status).toBe(
      200,
    );
    expect((await requestEmergency(customer, category)).status).toBe(201);
  });

  it('limits how many requests one user can make (10 per 15 minutes)', async () => {
    const limited = makeEmergencyApp({ apiRateLimit: { limit: 100_000 } });
    const category = await emergencyCategory();
    const customer = await customerWithAddress(limited.app);
    const statuses = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await customer.agent.post(`${API}/emergency`).send({
        categoryId: String(category._id),
        addressId: customer.addressId,
        description: 'Gas leak smell in the kitchen',
      });
      statuses.push(res.status);
      if (res.status === 201)
        await customer.agent.post(`${API}/emergency/${res.body.data.request.id}/cancel`).send({});
    }
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('finding workers', () => {
  async function scene() {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const w = {
      trusted: await emergencyWorker(app, category, {
        fullName: 'Trusted Tariq',
        km: 1,
        level: 'trusted',
        rating: 4.9,
      }),
      verified: await emergencyWorker(app, category, {
        fullName: 'Verified Vali',
        km: 2,
        level: 'verified',
      }),
      nearUnverified: await emergencyWorker(app, category, {
        fullName: 'Near Nadeem',
        km: 0.5,
        level: 'registered',
      }),
      // the ones who must NOT be offered the job:
      noEmergency: await emergencyWorker(app, category, {
        fullName: 'Not Emergency',
        km: 1,
        acceptsEmergency: false,
      }),
      offline: await emergencyWorker(app, category, {
        fullName: 'Offline Omar',
        km: 1,
        availability: 'offline',
      }),
      busy: await emergencyWorker(app, category, {
        fullName: 'Busy Bashir',
        km: 1,
        availability: 'busy',
      }),
      wrongCategory: await emergencyWorker(app, category, {
        fullName: 'Wrong Wasim',
        km: 1,
        categories: [await emergencyCategory()],
      }),
      tooFar: await emergencyWorker(app, category, { fullName: 'Far Farid', km: 12 }),
      smallRadius: await emergencyWorker(app, category, {
        fullName: 'Small Salman',
        km: 3,
        radiusKm: 1,
      }),
      suspended: await emergencyWorker(app, category, { fullName: 'Suspended Sami', km: 1 }),
      unlisted: await emergencyWorker(app, category, { fullName: 'Unlisted Umar', km: 1 }),
      noLocation: await emergencyWorker(app, category, {
        fullName: 'Nowhere Nasir',
        located: false,
      }),
    };
    const { User } = await import('../../src/models/index.js');
    await User.updateOne({ _id: w.suspended.user.id }, { $set: { status: 'suspended' } });
    await WorkerProfile.updateOne({ user: w.unlisted.user.id }, { $set: { isListed: false } });
    const request = (await requestEmergency(customer, category)).body.data.request;
    return { category, customer, w, request };
  }

  it('offers the job to the best eligible workers only, ranked, in a limited wave', async () => {
    const { w, request } = await scene();
    expect(await runDispatchJobs(scheduler)).toEqual([{ notified: 3 }]);

    const doc = await stored(request.id);
    expect(doc.dispatch).toMatchObject({ attempts: 1, currentRadiusKm: 5 });
    // verification first (trusted, verified), then the nearest of the rest
    expect(doc.candidates.map((c) => String(c.worker))).toEqual([
      w.trusted.user.id,
      w.verified.user.id,
      w.nearUnverified.user.id,
    ]);
    expect(doc.candidates.every((c) => c.response === 'pending' && c.wave === 1)).toBe(true);
    expect(doc.candidates[0].distanceKm).toBeCloseTo(1, 0);
    // nobody who was ineligible was asked
    const asked = new Set(doc.candidates.map((c) => String(c.worker)));
    for (const name of [
      'noEmergency',
      'offline',
      'busy',
      'wrongCategory',
      'tooFar',
      'smallRadius',
      'suspended',
      'unlisted',
      'noLocation',
    ]) {
      expect(asked.has(w[name].user.id), name).toBe(false);
    }
  });

  it('sends one high-priority notification per worker and schedules the answer deadline', async () => {
    const { w, request } = await scene();
    await runDispatchJobs(scheduler);
    const notes = jobsOf(scheduler, 'notify');
    expect(notes.map((n) => n.data.userId).sort()).toEqual(
      [w.trusted, w.verified, w.nearUnverified].map((x) => x.user.id).sort(),
    );
    expect(
      notes.every(
        (n) =>
          n.data.priority === 'high' &&
          n.data.type === 'emergency' &&
          n.data.entity.id === request.id,
      ),
    ).toBe(true);
    expect(notes[0].data.body).toMatch(/within 60 seconds/);
    const timeouts = jobsOf(scheduler, 'timeout');
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]).toMatchObject({
      delayMs: 60_000,
      data: { requestId: request.id, round: 0, attempt: 1 },
    });
  });

  it('workers see their open offers (no exact address, no customer), nobody else does', async () => {
    const { customer, w, request } = await scene();
    await runDispatchJobs(scheduler);
    const offers = (await w.trusted.agent.get(`${API}/emergency/offers`)).body.data.offers;
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({
      id: request.id,
      area: 'DHA',
      city: 'Karachi',
      myResponse: 'pending',
      charges: { totalPaisa: 100000 },
    });
    expect(new Date(offers[0].expiresAt) - Date.now()).toBeGreaterThan(55_000);
    const text = JSON.stringify(offers);
    for (const secret of ['House 12', customer.user.id, 'coordinates'])
      expect(text).not.toContain(secret);

    expect((await w.noEmergency.agent.get(`${API}/emergency/offers`)).body.data.offers).toEqual([]);
    expect((await customer.agent.get(`${API}/emergency/offers`)).status).toBe(403);
    const limited = await w.trusted.agent.get(`${API}/emergency/${request.id}`);
    expect(limited.body.data.request).toMatchObject({
      area: 'DHA',
      city: 'Karachi',
      myResponse: 'pending',
    });
  });
});

describe('widening the search', () => {
  it('an empty round widens the radius and tries again; stops after the maximum number of attempts', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const far = await emergencyWorker(app, category, {
      fullName: 'Far Farid',
      km: 8,
      radiusKm: 30,
    });
    const request = (await requestEmergency(customer, category)).body.data.request;

    expect(await runDispatchJobs(scheduler)).toEqual([{ next: 2 }]); // nobody within 5 km
    const next = jobsOf(scheduler, 'dispatch')[0];
    expect(next).toMatchObject({ delayMs: 1000, data: { attempt: 2 } }); // waits the retry delay
    expect((await stored(request.id)).dispatch).toMatchObject({ attempts: 1, currentRadiusKm: 5 });

    expect(await runDispatchJobs(scheduler)).toEqual([{ notified: 1 }]); // 11.7 km reaches him
    const doc = await stored(request.id);
    expect(doc.dispatch).toMatchObject({ attempts: 2, currentRadiusKm: 11.7 });
    expect(String(doc.candidates[0].worker)).toBe(far.user.id);
    expect(doc.candidates[0].wave).toBe(2);
  });

  it('ends with "no worker found" after the last attempt, frees the customer and tells them', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const request = (await requestEmergency(customer, category)).body.data.request;

    const outcomes = [];
    for (let i = 0; i < 5; i += 1) outcomes.push(...(await runDispatchJobs(scheduler)));
    expect(outcomes).toEqual([
      { next: 2 },
      { next: 3 },
      { next: 4 },
      { finalized: 'no_worker_found' },
    ]);
    expect(jobsOf(scheduler, 'dispatch').filter((j) => j.data.attempt > 4)).toHaveLength(0);

    const doc = await stored(request.id);
    expect(doc.status).toBe('no_worker_found');
    expect(doc.activeKey).toBeUndefined();
    const note = jobsOf(scheduler, 'notify').find((n) => n.data.userId === customer.user.id);
    expect(note.data).toMatchObject({
      type: 'emergency',
      priority: 'high',
      title: expect.stringMatching(/No worker/),
    });
    expect((await requestEmergency(customer, category)).status).toBe(201); // may try again
  });

  it('an overdue search ends as "expired"', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const request = (await requestEmergency(customer, category)).body.data.request;
    await EmergencyRequest.updateOne(
      { _id: request.id },
      { $set: { searchDeadlineAt: new Date(Date.now() - 1000) } },
    );
    expect(await runDispatchJobs(scheduler)).toEqual([{ finalized: 'expired' }]);
    expect((await stored(request.id)).activeKey).toBeUndefined();
  });
});

describe('dispatch jobs are idempotent', () => {
  it('running the same job twice, or a stale or irrelevant job, changes nothing', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const worker = await emergencyWorker(app, category);
    const request = (await requestEmergency(customer, category)).body.data.request;
    const job = jobsOf(scheduler, 'dispatch')[0].data;

    expect(await processDispatch(job, { scheduler })).toEqual({ notified: 1 });
    expect(await processDispatch(job, { scheduler })).toEqual({ skipped: 'stale' }); // duplicate delivery
    expect(await processDispatch({ ...job, round: 7 }, { scheduler })).toEqual({
      skipped: 'stale',
    });
    expect(await processDispatch({ ...job, attempt: 3 }, { scheduler })).toEqual({
      skipped: 'stale',
    });
    expect(await processDispatch({ ...job, requestId: oid }, { scheduler })).toEqual({
      skipped: 'not_searching',
    });

    const doc = await stored(request.id);
    expect(doc.candidates).toHaveLength(1);
    expect(jobsOf(scheduler, 'notify')).toHaveLength(1);
    expect(jobsOf(scheduler, 'timeout')).toHaveLength(1);
    expect(worker).toBeTruthy();
  });

  it('concurrent duplicate deliveries notify each worker exactly once', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    for (let i = 0; i < 4; i += 1)
      await emergencyWorker(app, category, { km: 1 + i * 0.3, fullName: `W${i}` });
    const request = (await requestEmergency(customer, category)).body.data.request;
    const job = jobsOf(scheduler, 'dispatch')[0].data;

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => processDispatch(job, { scheduler })),
    );
    expect(results.filter((r) => r.notified)).toHaveLength(1);
    const doc = await stored(request.id);
    expect(doc.candidates).toHaveLength(3);
    expect(new Set(doc.candidates.map((c) => String(c.worker))).size).toBe(3);
    expect(doc.dispatch.attempts).toBe(1);
  });

  it('a cancelled request is ignored by jobs that are still in the queue', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    await emergencyWorker(app, category);
    const request = (await requestEmergency(customer, category)).body.data.request;
    await customer.agent.post(`${API}/emergency/${request.id}/cancel`).send({ reason: 'Fixed it' });
    expect(await runDispatchJobs(scheduler)).toEqual([{ skipped: 'not_searching' }]);
    expect((await stored(request.id)).candidates).toHaveLength(0);
  });
});

describe('booking side effects stay consistent', () => {
  it('emergency bookings never appear in the open job feed', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const worker = await emergencyWorker(app, category);
    await requestEmergency(customer, category);
    expect((await worker.agent.get(`${API}/bookings/available`)).body.data.bookings).toEqual([]);
    expect(await Booking.countDocuments()).toBe(0); // the booking is only created when a worker accepts
  });
});
