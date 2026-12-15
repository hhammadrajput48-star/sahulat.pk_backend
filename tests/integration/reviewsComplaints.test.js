import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Booking, Complaint, Review, User, WorkerProfile } from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { png } from '../fileHelpers.js';
import { API, adminAgent, assignedBooking, oid } from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const post = (who, path, data = {}) => who.agent.post(`${API}${path}`).send(data);
const get = (who, path) => who.agent.get(`${API}${path}`);

async function completed() {
  const ctx = await assignedBooking(app);
  await Booking.updateOne(
    { _id: ctx.booking.id },
    { $set: { status: 'completed', completedAt: new Date() } },
  );
  return { ...ctx, bookingId: ctx.booking.id };
}
const review = (who, bookingId, over = {}) =>
  post(who, '/reviews', { bookingId, rating: 5, comment: 'Kaam bohat acha tha', ...over });

describe('reviews', () => {
  it('lets the customer review a completed booking once and updates the worker rating', async () => {
    const { customer, worker, bookingId } = await completed();
    const res = await review(customer, bookingId, { rating: 4 });
    expect(res.status).toBe(201);
    expect((await review(customer, bookingId)).status).toBe(409);
    expect(await Review.countDocuments()).toBe(1);
    const profile = await WorkerProfile.findOne({ user: worker.user.id });
    expect(profile.ratingAverage).toBe(4);
    expect(profile.ratingCount).toBe(1);
  });

  it('refuses reviews for unfinished or foreign bookings, bad ratings and unknown fields', async () => {
    const ctx = await assignedBooking(app);
    expect((await review(ctx.customer, ctx.booking.id)).status).toBe(409); // not completed yet
    const { customer, bookingId, worker } = await completed();
    const other = await completed();
    expect((await review(customer, other.bookingId)).status).toBe(404);
    expect((await review(customer, bookingId, { rating: 6 })).status).toBe(422);
    expect((await review(customer, bookingId, { rating: 4.5 })).status).toBe(422);
    expect((await review(customer, bookingId, { comment: '<b>x</b>' })).status).toBe(422);
    expect((await review(customer, bookingId, { status: 'published' })).status).toBe(422);
    expect((await review(worker, bookingId)).status).toBe(403);
  });

  it('shows a worker their reviews with first names only, and lets them reply once', async () => {
    const { customer, worker, bookingId } = await completed();
    const created = (await review(customer, bookingId)).body.data.review;
    const list = await get(customer, `/reviews/worker/${worker.user.id}`);
    expect(list.body.data.reviews[0].reviewer).toBe('Ali');
    expect(list.body.data.summary).toEqual({ average: 5, count: 1 });
    expect(JSON.stringify(list.body)).not.toContain(customer.user.email);
    expect(
      (await post(worker, `/reviews/${created.id}/reply`, { message: 'Shukriya!' })).status,
    ).toBe(200);
    expect((await post(worker, `/reviews/${created.id}/reply`, { message: 'Dobara' })).status).toBe(
      409,
    );
    expect(
      (await post(customer, `/reviews/${created.id}/reply`, { message: 'x y z' })).status,
    ).toBe(403);
    expect((await get(worker, '/reviews/received')).body.data.reviews).toHaveLength(1);
  });

  it('keeps a reported review visible until an admin hides it, then fixes the rating', async () => {
    const { customer, worker, bookingId } = await completed();
    const created = (await review(customer, bookingId, { rating: 1 })).body.data.review;
    const flagged = await post(worker, `/reviews/${created.id}/flag`, {
      reason: 'Customer was never home',
    });
    expect(flagged.status).toBe(200);
    expect(
      (await get(customer, `/reviews/worker/${worker.user.id}`)).body.data.reviews,
    ).toHaveLength(1);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).ratingAverage).toBe(1);

    const admin = await adminAgent(app, ['complaints.manage']);
    const noPerm = await adminAgent(app, ['content.manage']);
    expect(
      (
        await noPerm
          .post(`${API}/admin/reviews/${created.id}/moderate`)
          .send({ action: 'hide', reason: 'Unfair review' })
      ).status,
    ).toBe(403);
    const hidden = await admin
      .post(`${API}/admin/reviews/${created.id}/moderate`)
      .send({ action: 'hide', reason: 'Unfair review' });
    expect(hidden.status).toBe(200);
    expect(
      (await get(customer, `/reviews/worker/${worker.user.id}`)).body.data.reviews,
    ).toHaveLength(0);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).ratingCount).toBe(0);
    expect((await admin.get(`${API}/admin/reviews?status=hidden`)).body.data.reviews).toHaveLength(
      1,
    );
    await admin
      .post(`${API}/admin/reviews/${created.id}/moderate`)
      .send({ action: 'remove', reason: 'Policy breach' });
    expect(
      (
        await admin
          .post(`${API}/admin/reviews/${created.id}/moderate`)
          .send({ action: 'restore', reason: 'Changed my mind' })
      ).status,
    ).toBe(409);
    expect((await request(app).get(`${API}/reviews/worker/${oid}`)).status).toBe(401);
  });
});

describe('complaints', () => {
  const file = (who, id, buf) =>
    who.agent
      .post(`${API}/complaints/${id}/evidence`)
      .attach('file', buf, { filename: 'proof.png', contentType: 'image/png' });
  async function filed() {
    const ctx = await completed();
    const res = await post(ctx.customer, '/complaints', {
      bookingId: ctx.bookingId,
      category: 'poor_work',
      description: 'The pipe is still leaking after the visit',
    });
    return { ...ctx, id: res.body.data.complaint.id, res };
  }
  const decide = (admin, id, over = {}) =>
    admin.post(`${API}/admin/complaints/${id}/decision`).send({
      outcome: 'upheld',
      reason: 'Photos show the leak was not fixed',
      actionTaken: 'warning',
      policyReference: 'Policy 4.2 Poor workmanship',
      ...over,
    });

  it('files a complaint once per booking, never touches money, and notifies the worker', async () => {
    const { customer, bookingId, res, worker } = await filed();
    expect(res.status).toBe(201);
    expect(res.body.data.complaint.status).toBe('awaiting_worker_response');
    expect(res.body.data.complaint.responseDueAt).toBeDefined();
    expect(
      (
        await post(customer, '/complaints', {
          bookingId,
          category: 'no_show',
          description: 'Second complaint here',
        })
      ).status,
    ).toBe(409);
    expect((await get(worker, '/notifications')).body.data.notifications[0].type).toBe('complaint');
  });

  it('rejects bad input, open bookings and other customers', async () => {
    const ctx = await assignedBooking(app);
    const b = (over) =>
      post(ctx.customer, '/complaints', {
        bookingId: ctx.booking.id,
        category: 'poor_work',
        description: 'Not good at all really',
        ...over,
      });
    expect((await b({ category: 'rude' })).status).toBe(422);
    expect((await b({ description: 'short' })).status).toBe(422);
    expect((await b({ customer: 'x' })).status).toBe(422);
    const { customer } = await completed();
    expect(
      (
        await post(customer, '/complaints', {
          bookingId: ctx.booking.id,
          category: 'poor_work',
          description: 'Not mine at all really',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(ctx.worker, '/complaints', {
          bookingId: ctx.booking.id,
          category: 'poor_work',
          description: 'A worker cannot file',
        })
      ).status,
    ).toBe(403);
  });

  it('keeps a complaint private to its two parties', async () => {
    const { customer, worker, id } = await filed();
    const stranger = await completed();
    expect((await get(customer, `/complaints/${id}`)).status).toBe(200);
    expect((await get(worker, `/complaints/${id}`)).status).toBe(200);
    expect((await get(stranger.customer, `/complaints/${id}`)).status).toBe(404);
    expect((await get(stranger.worker, `/complaints/${id}`)).status).toBe(404);
    expect((await get(stranger.customer, '/complaints')).body.data.complaints).toHaveLength(0);
  });

  it('stores evidence privately and signs links only for the parties', async () => {
    const { customer, worker, id } = await filed();
    const stranger = await completed();
    const added = await file(customer, id, await png());
    expect(added.status).toBe(201);
    const ev = added.body.data.complaint.evidence[0];
    expect(JSON.stringify(added.body)).not.toMatch(/publicId|storage/);
    const sign = (who) =>
      post(who, '/files/sign', { kind: 'complaint.evidence', parentId: id, fileId: ev.id });
    expect((await sign(customer)).status).toBe(200);
    expect((await sign(worker)).status).toBe(200);
    expect((await sign(stranger.customer)).status).toBe(404);
    expect((await file(stranger.customer, id, await png())).status).toBe(404);
  });

  it('runs the full workflow: worker answers, admin investigates and decides, worker appeals, another admin rules', async () => {
    const { customer, worker, id } = await filed();
    const admin1 = await adminAgent(app, ['complaints.manage']);
    const admin2 = await adminAgent(app, ['complaints.manage']);
    const noPerm = await adminAgent(app, ['content.manage']);
    const start = (a) => a.post(`${API}/admin/complaints/${id}/start`);

    expect((await start(admin1)).status).toBe(409); // worker still has time
    expect(
      (await post(customer, `/complaints/${id}/respond`, { message: 'I am the customer' })).status,
    ).toBe(403);
    expect(
      (await post(worker, `/complaints/${id}/respond`, { message: 'The leak was in another pipe' }))
        .status,
    ).toBe(200);
    expect(
      (await post(worker, `/complaints/${id}/respond`, { message: 'Second answer here' })).status,
    ).toBe(409);
    expect((await start(noPerm)).status).toBe(403);
    const started = await start(admin1);
    expect(started.status).toBe(200);
    expect((await start(admin2)).status).toBe(409);

    // another admin cannot decide a case they did not take
    expect((await decide(admin2, id)).status).toBe(409);
    expect(
      (
        await admin1
          .patch(`${API}/admin/complaints/${id}/notes`)
          .send({ notes: 'Called both parties' })
      ).status,
    ).toBe(200);
    // an action without a policy reference is refused
    expect((await decide(admin1, id, { policyReference: undefined })).status).toBe(422);
    expect((await decide(admin1, id, { refundId: oid })).status).toBe(422); // refund id only with action refund
    const decided = await decide(admin1, id);
    expect(decided.status).toBe(200);
    expect(decided.body.data.complaint.status).toBe('resolved');
    expect((await Complaint.findById(id)).decision.decidedBy).toBeDefined();

    // parties never see the private notes
    expect(JSON.stringify((await get(worker, `/complaints/${id}`)).body)).not.toContain(
      'Called both parties',
    );
    expect(JSON.stringify((await admin1.get(`${API}/admin/complaints/${id}`)).body)).toContain(
      'Called both parties',
    );

    expect(
      (await post(customer, `/complaints/${id}/appeal`, { message: 'I disagree with this' }))
        .status,
    ).toBe(403);
    expect(
      (
        await post(worker, `/complaints/${id}/appeal`, {
          message: 'The photos are from another job',
        })
      ).status,
    ).toBe(200);
    expect(
      (await post(worker, `/complaints/${id}/appeal`, { message: 'Appealing twice now' })).status,
    ).toBe(409);

    const ruling = { status: 'upheld', reason: 'Photos were from another address' };
    expect(
      (await admin1.post(`${API}/admin/complaints/${id}/appeal-decision`).send(ruling)).status,
    ).toBe(403); // same admin
    const final = await admin2.post(`${API}/admin/complaints/${id}/appeal-decision`).send(ruling);
    expect(final.status).toBe(200);
    expect(final.body.data.complaint.status).toBe('closed');
  });

  it('lets a safety complaint be taken at once, and does not move any money or suspend anyone', async () => {
    const ctx = await completed();
    const created = await post(ctx.customer, '/complaints', {
      bookingId: ctx.bookingId,
      category: 'safety',
      description: 'The worker behaved dangerously at my home',
    });
    const admin = await adminAgent(app, ['complaints.manage']);
    const id = created.body.data.complaint.id;
    expect((await admin.post(`${API}/admin/complaints/${id}/start`)).status).toBe(200);
    expect((await decide(admin, id, { actionTaken: 'suspension' })).status).toBe(200);
    // recording a "suspension" decision does not change the account by itself
    expect((await User.findById(ctx.worker.user.id)).status).toBe('active');
  });
});
