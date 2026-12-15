import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  Booking,
  CommissionRule,
  EmergencyRequest,
  User,
  WorkerProfile,
} from '../../src/models/index.js';
import {
  failDispatch,
  processDispatch,
  processSweep,
  processTimeout,
} from '../../src/modules/emergency/emergency.dispatch.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { API, adminAgent, customerWithAddress, oid } from '../marketplaceHelpers.js';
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
const post = (who, path, body) => who.agent.post(`${API}${path}`).send(body ?? {});

// customer + `count` workers (1 km apart) who have all been offered the job
async function offered(count = 3, extra = {}) {
  const category = await emergencyCategory();
  const customer = await customerWithAddress(app);
  const workers = [];
  for (let i = 0; i < count; i += 1)
    workers.push(
      await emergencyWorker(app, category, { km: 1 + i, fullName: `Worker ${i + 1}`, ...extra }),
    );
  const request = (await requestEmergency(customer, category)).body.data.request;
  await runDispatchJobs(scheduler);
  return { category, customer, workers, request };
}

describe('accepting the job', () => {
  it('the first worker to accept gets it: booking, price, address and status are all set', async () => {
    const { customer, workers, request } = await offered();
    const [first, second] = workers;
    const res = await post(first, `/emergency/${request.id}/accept`, { etaMinutes: 15 });
    expect(res.status).toBe(200);
    expect(res.body.data.request.address.line1).toBe('House 12, Street 4'); // the winner gets the exact address
    expect(res.body.data.request.status).toBe('assigned');

    const doc = await stored(request.id);
    expect(doc).toMatchObject({ status: 'assigned' });
    expect(String(doc.assignedWorker)).toBe(first.user.id);
    expect(doc.activeKey).toBeTruthy(); // still "active" until the job ends
    expect(doc.candidates.map((c) => c.response)).toEqual([
      'accepted',
      'unavailable',
      'unavailable',
    ]);

    const booking = await Booking.findById(res.body.data.bookingId);
    expect(booking).toMatchObject({
      mode: 'emergency',
      status: 'assigned',
      paymentStatus: 'unpaid',
    });
    expect(String(booking.worker)).toBe(first.user.id);
    expect(String(booking.customer)).toBe(customer.user.id);
    expect(String(booking.emergencyRequest)).toBe(request.id);
    expect(booking.address).toMatchObject({ line1: 'House 12, Street 4', area: 'DHA' });
    expect(booking.pricing.toObject()).toMatchObject({
      totalAmountPaisa: 100000,
      emergencyChargePaisa: 50000,
      commissionRateBps: 1000,
      commissionAmountPaisa: 10000,
      workerEarningPaisa: 90000,
      currency: 'PKR',
    });
    expect(String(doc.booking)).toBe(String(booking._id));

    expect((await WorkerProfile.findOne({ user: first.user.id })).availability).toBe('busy');
    expect((await WorkerProfile.findOne({ user: second.user.id })).availability).toBe('available');
    expect(
      (await first.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking.address.line1,
    ).toBe('House 12, Street 4');

    const note = jobsOf(scheduler, 'notify').find((n) => n.data.userId === customer.user.id);
    expect(note.data).toMatchObject({
      type: 'emergency',
      priority: 'high',
      title: expect.stringMatching(/on the way/),
    });
    expect((await second.agent.get(`${API}/emergency/offers`)).body.data.offers).toEqual([]);
  });

  it('a second worker is told the job is taken; there is exactly one booking', async () => {
    const { workers, request } = await offered();
    expect((await post(workers[1], `/emergency/${request.id}/accept`)).status).toBe(200);
    const late = await post(workers[0], `/emergency/${request.id}/accept`);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('OFFER_UNAVAILABLE');
    expect((await post(workers[1], `/emergency/${request.id}/accept`)).status).toBe(409); // not twice
    expect(await Booking.countDocuments()).toBe(1);
  });

  it('the customer sees the worker and an ETA only when the worker gave one', async () => {
    const a = await offered();
    const before = (await a.customer.agent.get(`${API}/emergency/${a.request.id}`)).body.data
      .request;
    expect(before).not.toHaveProperty('eta');
    expect(before).not.toHaveProperty('assignedWorkerInfo');

    await post(a.workers[0], `/emergency/${a.request.id}/accept`); // no ETA given
    const noEta = (await a.customer.agent.get(`${API}/emergency/${a.request.id}`)).body.data
      .request;
    expect(noEta.status).toBe('assigned');
    expect(noEta).not.toHaveProperty('eta'); // never guessed from distance
    expect(noEta.assignedWorkerInfo).toMatchObject({
      fullName: 'Worker 1',
      verificationLevel: 'registered',
    });
    expect(JSON.stringify(noEta)).not.toMatch(/email|phone|passwordHash|activeKey/);

    const b = await offered();
    await post(b.workers[0], `/emergency/${b.request.id}/accept`, { etaMinutes: 20 });
    const eta = (await b.customer.agent.get(`${API}/emergency/${b.request.id}`)).body.data.request
      .eta;
    expect(eta).toMatchObject({ source: 'worker_reported', isReliable: true });
    expect(new Date(eta.estimatedArrivalAt) - Date.now()).toBeGreaterThan(19 * 60_000);
  });

  it('uses the admin commission rule for the category', async () => {
    const { category, workers, request } = await offered(1);
    const admin = await User.create({
      fullName: 'Admin',
      email: 'a@example.com',
      passwordHash: 'x',
      role: 'admin',
    });
    await CommissionRule.create({
      category: category._id,
      rateBps: 2000,
      effectiveFrom: new Date(Date.now() - 60_000),
      createdBy: admin._id,
    });
    const res = await post(workers[0], `/emergency/${request.id}/accept`);
    const booking = await Booking.findById(res.body.data.bookingId);
    expect(booking.pricing).toMatchObject({
      commissionRateBps: 2000,
      commissionAmountPaisa: 20000,
      workerEarningPaisa: 80000,
    });
  });

  it('three workers accepting at the same instant: exactly one wins, every time', async () => {
    for (let round = 0; round < 3; round += 1) {
      await clearDb();
      scheduler.reset();
      const { workers, request } = await offered();
      const results = await Promise.all(
        workers.map((w) => post(w, `/emergency/${request.id}/accept`)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      const winner = workers[results.findIndex((r) => r.status === 200)];
      const doc = await stored(request.id);
      expect(String(doc.assignedWorker)).toBe(winner.user.id);
      expect(await Booking.countDocuments()).toBe(1);
      expect(String((await Booking.findOne()).worker)).toBe(winner.user.id);
      expect(doc.candidates.filter((c) => c.response === 'accepted')).toHaveLength(1);
      expect(await WorkerProfile.countDocuments({ availability: 'busy' })).toBe(1);
    }
  });

  it('is refused for people who were not offered the job, customers and anonymous users', async () => {
    const { category, customer, request } = await offered(1);
    const outsider = await emergencyWorker(app, category, { km: 2, fullName: 'Outsider' });
    expect((await post(outsider, `/emergency/${request.id}/accept`)).status).toBe(404);
    expect((await post(customer, `/emergency/${request.id}/accept`)).status).toBe(403);
    expect((await request_(app).post(`${API}/emergency/${request.id}/accept`)).status).toBe(401);
    expect((await post(outsider, `/emergency/${oid}/accept`)).status).toBe(404);
    expect((await stored(request.id)).status).toBe('searching');
  });

  it('validates the ETA', async () => {
    const { workers, request } = await offered(1);
    for (const bad of [
      { etaMinutes: 0 },
      { etaMinutes: 241 },
      { etaMinutes: 1.5 },
      { etaMinutes: '10' },
      { etaMinutes: 5, status: 'done' },
    ]) {
      expect((await post(workers[0], `/emergency/${request.id}/accept`, bad)).status).toBe(422);
    }
    expect((await stored(request.id)).status).toBe('searching');
  });

  it('a worker who went offline after being notified cannot take the job', async () => {
    const { workers, request } = await offered();
    await workers[0].agent
      .patch(`${API}/workers/me/availability`)
      .send({ availability: 'offline' });
    const res = await post(workers[0], `/emergency/${request.id}/accept`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('WORKER_UNAVAILABLE');
    expect((await stored(request.id)).status).toBe('searching');
    expect((await post(workers[1], `/emergency/${request.id}/accept`)).status).toBe(200); // the others still can
  });

  it('an answer that arrives after the time limit is refused, even before the timeout job runs', async () => {
    const { workers, request } = await offered(1);
    await EmergencyRequest.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(request.id) },
      { $set: { 'candidates.0.notifiedAt': new Date(Date.now() - 61_000) } },
    );
    expect((await post(workers[0], `/emergency/${request.id}/accept`)).status).toBe(409);
    expect((await workers[0].agent.get(`${API}/emergency/offers`)).body.data.offers).toEqual([]);
    expect(await Booking.countDocuments()).toBe(0);
  });
});

const request_ = request;

describe('declining the job', () => {
  it('a decline is recorded; the next round starts only when everyone in the round has answered', async () => {
    const { workers, request } = await offered();
    expect((await post(workers[0], `/emergency/${request.id}/reject`)).status).toBe(200);
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(0); // two workers are still deciding
    expect((await workers[0].agent.get(`${API}/emergency/offers`)).body.data.offers).toEqual([]);

    await post(workers[1], `/emergency/${request.id}/reject`);
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(0);
    await post(workers[2], `/emergency/${request.id}/reject`);
    const next = jobsOf(scheduler, 'dispatch');
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      delayMs: 0,
      data: { requestId: request.id, round: 0, attempt: 2 },
    }); // no waiting for the timeout
    expect((await stored(request.id)).candidates.map((c) => c.response)).toEqual([
      'rejected',
      'rejected',
      'rejected',
    ]);
  });

  it('cannot be declined twice, by outsiders, or after someone else took the job', async () => {
    const { category, workers, request } = await offered();
    const outsider = await emergencyWorker(app, category, { km: 2, fullName: 'Outsider' });
    await post(workers[0], `/emergency/${request.id}/reject`);
    expect((await post(workers[0], `/emergency/${request.id}/reject`)).status).toBe(409);
    expect((await post(outsider, `/emergency/${request.id}/reject`)).status).toBe(404);
    await post(workers[1], `/emergency/${request.id}/accept`);
    expect((await post(workers[2], `/emergency/${request.id}/reject`)).status).toBe(409);
  });

  it('a declining worker is never asked again in later rounds', async () => {
    const { workers, request } = await offered(4); // wave of 3 + a 4th worker waiting
    for (const w of workers.slice(0, 3)) await post(w, `/emergency/${request.id}/reject`);
    await runDispatchJobs(scheduler);
    const doc = await stored(request.id);
    expect(doc.candidates.filter((c) => c.wave === 2).map((c) => String(c.worker))).toEqual([
      workers[3].user.id,
    ]);
  });
});

describe('workers who do not answer (timeouts)', () => {
  it('the timeout marks them, starts the next round with NEW workers, and closes their offers', async () => {
    const { workers, request } = await offered(4);
    const timeout = jobsOf(scheduler, 'timeout')[0].data;
    expect(await processTimeout(timeout, { scheduler })).toEqual({ next: 2 });
    expect((await stored(request.id)).candidates.map((c) => c.response)).toEqual([
      'timeout',
      'timeout',
      'timeout',
    ]);
    expect((await post(workers[0], `/emergency/${request.id}/accept`)).status).toBe(409); // too late now

    expect(await runDispatchJobs(scheduler)).toEqual([{ notified: 1 }]);
    const doc = await stored(request.id);
    expect(doc.candidates.filter((c) => c.wave === 2).map((c) => String(c.worker))).toEqual([
      workers[3].user.id,
    ]);
    expect((await post(workers[3], `/emergency/${request.id}/accept`)).status).toBe(200);
  });

  it('a duplicate or late timeout job is harmless', async () => {
    const { workers } = await offered(3);
    const timeout = jobsOf(scheduler, 'timeout')[0].data;
    await processTimeout(timeout, { scheduler });
    await processTimeout(timeout, { scheduler });
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(1); // scheduled once, not twice

    const a = await offered(1);
    await post(a.workers[0], `/emergency/${a.request.id}/accept`);
    const stale = jobsOf(scheduler, 'timeout').find((j) => j.data.requestId === a.request.id).data;
    expect(await processTimeout(stale, { scheduler })).toEqual({ skipped: 'not_searching' });
    expect((await stored(a.request.id)).status).toBe('assigned');
    expect(workers.length).toBe(3);
  });

  it('a timeout does not disturb a round that already ended because everyone declined', async () => {
    const { workers, request } = await offered(3);
    for (const w of workers) await post(w, `/emergency/${request.id}/reject`);
    const timeout = jobsOf(scheduler, 'timeout')[0].data;
    await processTimeout(timeout, { scheduler });
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(1); // still just attempt 2
  });
});

describe('cancelling', () => {
  it('the customer can cancel while searching; queued jobs do nothing afterwards', async () => {
    const { customer, request } = await offered(2);
    const res = await post(customer, `/emergency/${request.id}/cancel`, {
      reason: 'Fixed it myself',
    });
    expect(res.body.data.request).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Fixed it myself',
    });
    const doc = await stored(request.id);
    expect(doc.activeKey).toBeUndefined();
    expect(await processTimeout(jobsOf(scheduler, 'timeout')[0].data, { scheduler })).toEqual({
      skipped: 'not_searching',
    });
    expect(await post(customer, `/emergency/${request.id}/cancel`)).toMatchObject({ status: 409 });
  });

  it('cancelling after assignment cancels the booking, frees the worker and tells them', async () => {
    const { customer, workers, request } = await offered();
    const accepted = await post(workers[0], `/emergency/${request.id}/accept`);
    scheduler.jobs.length = 0;
    expect((await post(customer, `/emergency/${request.id}/cancel`)).status).toBe(200);

    expect((await Booking.findById(accepted.body.data.bookingId)).status).toBe('cancelled');
    expect((await stored(request.id)).activeKey).toBeUndefined();
    expect((await WorkerProfile.findOne({ user: workers[0].user.id })).availability).toBe(
      'available',
    );
    const note = jobsOf(scheduler, 'notify').find((n) => n.data.userId === workers[0].user.id);
    expect(note.data.title).toMatch(/cancelled/i);
  });

  it('is refused once the worker has started, and for other customers, workers and anonymous users', async () => {
    const { workers, customer, category, request } = await offered();
    const accepted = await post(workers[0], `/emergency/${request.id}/accept`);
    await post(workers[0], `/bookings/${accepted.body.data.bookingId}/start`);
    expect((await post(customer, `/emergency/${request.id}/cancel`)).status).toBe(409);
    expect((await stored(request.id)).status).toBe('assigned');
    expect((await Booking.findById(accepted.body.data.bookingId)).status).toBe('in_progress');

    const stranger = await customerWithAddress(app);
    expect((await post(stranger, `/emergency/${request.id}/cancel`)).status).toBe(404);
    expect((await post(workers[0], `/emergency/${request.id}/cancel`)).status).toBe(403);
    expect((await request_(app).post(`${API}/emergency/${request.id}/cancel`)).status).toBe(401);
    expect(category).toBeTruthy();
  });

  it('cancel and accept at the same moment always leave a consistent state', async () => {
    for (let round = 0; round < 4; round += 1) {
      await clearDb();
      scheduler.reset();
      const { customer, workers, request } = await offered(1);
      await Promise.all([
        post(customer, `/emergency/${request.id}/cancel`),
        post(workers[0], `/emergency/${request.id}/accept`),
      ]);
      expect((await stored(request.id)).status).toBe('cancelled');
      expect((await stored(request.id)).activeKey).toBeUndefined();
      for (const booking of await Booking.find()) expect(booking.status).toBe('cancelled');
      expect((await WorkerProfile.findOne({ user: workers[0].user.id })).availability).toBe(
        'available',
      );
    }
  });
});

describe('the worker withdrawing after accepting', () => {
  it('re-opens the search for the same customer and never re-offers it to the same worker', async () => {
    const { customer, workers, request } = await offered(4);
    const accepted = await post(workers[0], `/emergency/${request.id}/accept`, { etaMinutes: 10 });
    scheduler.jobs.length = 0;

    expect(
      (await post(workers[0], `/emergency/${request.id}/withdraw`, { reason: 'Car broke down' }))
        .status,
    ).toBe(200);
    const booking = await Booking.findById(accepted.body.data.bookingId);
    expect(booking).toMatchObject({ status: 'cancelled', cancellationReason: 'Car broke down' });
    expect(String(booking.cancelledBy)).toBe(workers[0].user.id);

    const doc = await stored(request.id);
    expect(doc).toMatchObject({ status: 'searching' });
    expect(doc.dispatch).toMatchObject({ round: 1, attempts: 0 });
    for (const gone of ['assignedWorker', 'booking']) expect(doc[gone]).toBeUndefined();
    expect(doc.eta.estimatedArrivalAt).toBeUndefined(); // the old worker's ETA is gone
    expect(doc.activeKey).toBeTruthy(); // the customer still cannot open a duplicate
    expect(jobsOf(scheduler, 'dispatch')[0].data).toMatchObject({
      requestId: request.id,
      round: 1,
      attempt: 1,
    });
    expect(
      jobsOf(scheduler, 'notify').find((n) => n.data.userId === customer.user.id).data.title,
    ).toMatch(/another worker/i);

    // old jobs from the first search are stale; the new search skips the worker who withdrew
    expect(
      await processDispatch({ requestId: request.id, round: 0, attempt: 2 }, { scheduler }),
    ).toEqual({ skipped: 'stale' });
    await runDispatchJobs(scheduler);
    const asked = (await stored(request.id)).candidates
      .filter((c) => c.wave === 1 && c.response === 'pending')
      .map((c) => String(c.worker));
    expect(asked).toEqual([workers[3].user.id]); // only the 4th worker had not been asked
    expect(asked).not.toContain(workers[0].user.id);
    expect((await post(workers[3], `/emergency/${request.id}/accept`)).status).toBe(200);
  });

  it('is refused once the job has started, for other workers, customers, and through the plain booking endpoint', async () => {
    const { customer, workers, request } = await offered();
    const accepted = await post(workers[0], `/emergency/${request.id}/accept`);
    const bookingId = accepted.body.data.bookingId;

    expect((await post(workers[1], `/emergency/${request.id}/withdraw`)).status).toBe(404);
    expect((await post(customer, `/emergency/${request.id}/withdraw`)).status).toBe(403);
    const viaBooking = await post(workers[0], `/bookings/${bookingId}/withdraw`);
    expect(viaBooking.status).toBe(409);
    expect(viaBooking.body.code).toBe('USE_EMERGENCY_WITHDRAW');

    await post(workers[0], `/bookings/${bookingId}/start`);
    expect((await post(workers[0], `/emergency/${request.id}/withdraw`)).status).toBe(409);
    expect((await stored(request.id)).status).toBe('assigned');
    expect((await Booking.findById(bookingId)).status).toBe('in_progress');
  });
});

describe('arrival time', () => {
  it('only the assigned worker can set or change it', async () => {
    const { customer, workers, request } = await offered();
    const patch = (who, body) => who.agent.patch(`${API}/emergency/${request.id}/eta`).send(body);
    expect((await patch(workers[0], { etaMinutes: 10 })).status).toBe(404); // not assigned yet
    await post(workers[0], `/emergency/${request.id}/accept`);
    expect((await patch(workers[0], { etaMinutes: 25 })).body.data.request.eta).toMatchObject({
      source: 'worker_reported',
      isReliable: true,
    });
    expect((await patch(workers[1], { etaMinutes: 5 })).status).toBe(404);
    expect((await patch(customer, { etaMinutes: 5 })).status).toBe(403);
    for (const bad of [
      {},
      { etaMinutes: 0 },
      { etaMinutes: 999 },
      { etaMinutes: 5, isReliable: false },
    ])
      expect((await patch(workers[0], bad)).status).toBe(422);
    const seen = (await customer.agent.get(`${API}/emergency/${request.id}`)).body.data.request.eta;
    expect(new Date(seen.estimatedArrivalAt) - Date.now()).toBeGreaterThan(24 * 60_000);
  });
});

describe('finishing the job', () => {
  async function assigned() {
    const ctx = await offered();
    const accepted = await post(ctx.workers[0], `/emergency/${ctx.request.id}/accept`);
    return { ...ctx, bookingId: accepted.body.data.bookingId };
  }

  it('completion closes the request, frees the worker and lets the customer ask again', async () => {
    const { customer, workers, request, category, bookingId } = await assigned();
    await post(workers[0], `/bookings/${bookingId}/start`);
    await post(workers[0], `/bookings/${bookingId}/complete`);
    expect((await stored(request.id)).status).toBe('assigned'); // not before the customer confirms
    await post(customer, `/bookings/${bookingId}/confirm`);

    const doc = await stored(request.id);
    expect(doc).toMatchObject({ status: 'completed' });
    expect(doc.activeKey).toBeUndefined();
    expect(doc.completedAt).toBeTruthy();
    const profile = await WorkerProfile.findOne({ user: workers[0].user.id });
    expect(profile).toMatchObject({ availability: 'available', completedJobs: 1 });
    expect((await requestEmergency(customer, category)).status).toBe(201);
  });

  it('a dispute also closes the request and frees the worker', async () => {
    const { customer, workers, request, bookingId } = await assigned();
    await post(workers[0], `/bookings/${bookingId}/start`);
    expect(
      (
        await post(customer, `/bookings/${bookingId}/dispute`, {
          reason: 'The worker left without fixing it',
        })
      ).status,
    ).toBe(200);
    expect(await stored(request.id)).toMatchObject({ status: 'completed' });
    expect((await WorkerProfile.findOne({ user: workers[0].user.id })).availability).toBe(
      'available',
    );
  });

  it('cancelling the booking through the booking endpoint closes the emergency too', async () => {
    const { customer, workers, request, bookingId } = await assigned();
    expect((await post(customer, `/bookings/${bookingId}/cancel`)).status).toBe(200);
    const doc = await stored(request.id);
    expect(doc.status).toBe('cancelled');
    expect(doc.activeKey).toBeUndefined();
    expect((await WorkerProfile.findOne({ user: workers[0].user.id })).availability).toBe(
      'available',
    );
  });

  it('shows up in the customer booking list as an emergency booking', async () => {
    const { customer, bookingId } = await assigned();
    const list = (await customer.agent.get(`${API}/bookings`)).body.data.bookings;
    expect(list.find((b) => b.id === bookingId)).toMatchObject({
      mode: 'emergency',
      status: 'assigned',
      title: expect.stringMatching(/^Emergency:/),
    });
  });
});

describe('who can see what', () => {
  it('customers see only their own requests; outsiders get 404; offered workers get the limited view', async () => {
    const { customer, workers, category, request } = await offered(2);
    const stranger = await customerWithAddress(app);
    const outsider = await emergencyWorker(app, category, { km: 3, fullName: 'Outsider' });
    expect((await stranger.agent.get(`${API}/emergency/${request.id}`)).status).toBe(404);
    expect((await outsider.agent.get(`${API}/emergency/${request.id}`)).status).toBe(404);
    expect((await request_(app).get(`${API}/emergency/${request.id}`)).status).toBe(401);
    expect((await stranger.agent.get(`${API}/emergency`)).body.data.requests).toEqual([]);
    expect(
      (await customer.agent.get(`${API}/emergency`)).body.data.requests.map((r) => r.id),
    ).toEqual([request.id]);
    expect(
      (await customer.agent.get(`${API}/emergency?status=assigned`)).body.data.requests,
    ).toEqual([]);
    expect((await customer.agent.get(`${API}/emergency?status=bogus`)).status).toBe(422);

    const limited = (await workers[0].agent.get(`${API}/emergency/${request.id}`)).body.data
      .request;
    expect(JSON.stringify(limited)).not.toMatch(/House 12|coordinates/);
    expect((await customer.agent.get(`${API}/emergency/not-an-id`)).status).toBe(422);
  });

  it('admins with bookings.manage can monitor requests and see every candidate; the job queue needs super', async () => {
    const { workers, request } = await offered(2);
    const monitor = await adminAgent(app, ['bookings.manage']);
    const superAdmin = await adminAgent(app, ['super']);
    const wrong = await adminAgent(app, ['content.manage']);

    const list = await monitor.get(`${API}/admin/emergency?status=searching`);
    expect(list.body.data.requests.map((r) => r.id)).toEqual([request.id]);
    const one = (await monitor.get(`${API}/admin/emergency/${request.id}`)).body.data.request;
    expect(one.candidates.map((c) => c.worker)).toEqual(workers.map((w) => w.user.id));
    expect(one).not.toHaveProperty('idempotencyKey');
    expect((await wrong.get(`${API}/admin/emergency`)).status).toBe(403);
    expect((await monitor.get(`${API}/admin/emergency/${oid}`)).status).toBe(404);

    expect((await monitor.get(`${API}/admin/jobs`)).status).toBe(403);
    const stats = await superAdmin.get(`${API}/admin/jobs`);
    expect(stats.body.data).toMatchObject({ driver: 'memory' });
  });
});

describe('the safety-net sweeper', () => {
  const age = async (id, fields) =>
    EmergencyRequest.collection.updateOne(
      { _id: new (await import('mongoose')).default.Types.ObjectId(id) },
      { $set: fields },
    );

  it('leaves healthy searches alone and is safe to run repeatedly', async () => {
    const { request } = await offered(2);
    scheduler.jobs.length = 0;
    expect(await processSweep({ scheduler })).toEqual({ expired: 0, timedOut: 0, restarted: 0 });
    expect(await processSweep({ scheduler })).toEqual({ expired: 0, timedOut: 0, restarted: 0 });
    expect(scheduler.jobs).toHaveLength(0);
    expect((await stored(request.id)).candidates.every((c) => c.response === 'pending')).toBe(true);
  });

  it('rescues a round whose timeout job was lost', async () => {
    const { request } = await offered(4);
    await age(request.id, {
      'candidates.0.notifiedAt': new Date(Date.now() - 5 * 60_000),
      'candidates.1.notifiedAt': new Date(Date.now() - 5 * 60_000),
      'candidates.2.notifiedAt': new Date(Date.now() - 5 * 60_000),
    });
    scheduler.reset(); // the "lost" jobs
    expect(await processSweep({ scheduler })).toEqual({ expired: 0, timedOut: 1, restarted: 0 });
    expect((await stored(request.id)).candidates.map((c) => c.response)).toEqual([
      'timeout',
      'timeout',
      'timeout',
    ]);
    expect(jobsOf(scheduler, 'dispatch')[0].data.attempt).toBe(2);
    await processSweep({ scheduler });
    expect(jobsOf(scheduler, 'dispatch')).toHaveLength(1); // not duplicated
  });

  it('restarts a search whose dispatch job was lost (e.g. Redis was wiped)', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    await emergencyWorker(app, category);
    const request = (await requestEmergency(customer, category)).body.data.request;
    scheduler.reset(); // the dispatch job vanished (e.g. Redis was wiped)
    expect(await processSweep({ scheduler })).toEqual({ expired: 0, timedOut: 0, restarted: 0 }); // too early to judge
    await age(request.id, { createdAt: new Date(Date.now() - 5 * 60_000) });
    expect(await processSweep({ scheduler })).toEqual({ expired: 0, timedOut: 0, restarted: 1 });
    expect(await runDispatchJobs(scheduler)).toEqual([{ notified: 1 }]);
  });

  it('ends searches past their deadline', async () => {
    const { request } = await offered(1);
    await age(request.id, { searchDeadlineAt: new Date(Date.now() - 1000) });
    expect(await processSweep({ scheduler })).toEqual({ expired: 1, timedOut: 0, restarted: 0 });
    expect(await stored(request.id)).toMatchObject({ status: 'expired' });
    expect((await stored(request.id)).activeKey).toBeUndefined();
  });

  it('a dispatch job that fails all its retries never leaves the customer waiting', async () => {
    const { customer, request } = await offered(1);
    expect(await failDispatch(request.id, scheduler)).toEqual({ finalized: 'no_worker_found' });
    expect((await stored(request.id)).status).toBe('no_worker_found');
    expect(
      jobsOf(scheduler, 'notify').some(
        (n) => n.data.userId === customer.user.id && /No worker/.test(n.data.title),
      ),
    ).toBe(true);
    expect(await failDispatch(request.id, scheduler)).toEqual({ skipped: 'not_searching' });
  });
});
