import { randomBytes } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmergencyRequest, Notification } from '../../src/models/index.js';
import { startEmergencyWorker } from '../../src/jobs/emergency.worker.js';
import { DEFAULT_JOB_OPTIONS, createBullScheduler } from '../../src/queues/scheduler.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { API, customerWithAddress } from '../marketplaceHelpers.js';
import {
  emergencyCategory,
  emergencyWorker,
  makeEmergencyApp,
  requestEmergency,
} from '../emergencyHelpers.js';
import { makeApp } from '../authHelpers.js';

// These tests use a REAL Redis and the real BullMQ worker. They run only when a Redis URL is provided:
//   TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
// (They use a private key prefix, so they never touch your real queues.)
const REDIS_URL = process.env.TEST_REDIS_URL;
const suite = REDIS_URL ? describe : describe.skip;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check, { timeout = 10_000, every = 100 } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('waitFor timed out');
    await sleep(every);
  }
}

suite('emergency dispatch on real Redis + BullMQ', () => {
  const prefix = `test-${randomBytes(4).toString('hex')}`;
  let connections;
  let scheduler;
  let worker;
  let app;

  beforeAll(async () => {
    await connectTestDb();
    const conn = () => new Redis(REDIS_URL, { maxRetriesPerRequest: null });
    connections = [conn(), conn()];
    scheduler = createBullScheduler({ connection: connections[0], prefix });
    worker = startEmergencyWorker({
      connection: connections[1],
      prefix,
      scheduler,
      concurrency: 3,
    });
    app = makeApp({ emergencyScheduler: scheduler });
  });
  afterAll(async () => {
    await worker?.close();
    await scheduler?.queue.obliterate({ force: true }).catch(() => {});
    await scheduler?.close();
    await Promise.all((connections ?? []).map((c) => c.quit()));
    await dropTestDb();
  });
  beforeEach(clearDb);

  it('adding the same job twice creates it once (duplicate prevention)', async () => {
    const requestId = randomBytes(12).toString('hex');
    await scheduler.enqueueDispatch({ requestId, round: 0, attempt: 1, delayMs: 60_000 });
    await scheduler.enqueueDispatch({ requestId, round: 0, attempt: 1, delayMs: 60_000 });
    const job = await scheduler.queue.getJob(`dispatch-${requestId}-r0-a1`);
    expect(job.opts.delay).toBe(60_000);
    const delayed = await scheduler.queue.getDelayed();
    expect(delayed.filter((j) => j.data.requestId === requestId)).toHaveLength(1);
    await job.remove();
  });

  it('jobs carry the retry policy: 5 attempts with exponential backoff', async () => {
    const requestId = randomBytes(12).toString('hex');
    await scheduler.enqueueTimeout({ requestId, round: 0, attempt: 1, delayMs: 60_000 });
    const job = await scheduler.queue.getJob(`timeout-${requestId}-r0-a1`);
    expect(job.opts).toMatchObject({
      attempts: DEFAULT_JOB_OPTIONS.attempts,
      backoff: { type: 'exponential' },
    });
    await job.remove();
  });

  it('the whole flow runs through the real worker: offers, notifications, accept, assignment', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const w = await emergencyWorker(app, category, { km: 1, fullName: 'Queue Worker' });
    const created = await requestEmergency(customer, category);
    expect(created.status).toBe(201);
    const id = created.body.data.request.id;

    // the dispatch job is picked up by the real worker and the worker is offered the job
    const doc = await waitFor(async () => {
      const r = await EmergencyRequest.findById(id);
      return r.candidates.length ? r : null;
    });
    expect(String(doc.candidates[0].worker)).toBe(w.user.id);
    expect(doc.dispatch.attempts).toBe(1);

    // the high-priority notification was created by a background job
    const offer = await waitFor(() => Notification.findOne({ user: w.user.id, type: 'emergency' }));
    expect(offer).toMatchObject({ priority: 'high', title: 'Emergency request nearby' });

    const accepted = await w.agent.post(`${API}/emergency/${id}/accept`).send({ etaMinutes: 12 });
    expect(accepted.status).toBe(200);
    expect((await EmergencyRequest.findById(id)).status).toBe('assigned');
    const told = await waitFor(() =>
      Notification.findOne({ user: customer.user.id, type: 'emergency' }),
    );
    expect(told.title).toMatch(/on the way/);
  });

  it('an unanswered offer times out, then the next round runs automatically', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    await emergencyWorker(app, category, { km: 1, fullName: 'Sleeping Worker' });
    const id = (await requestEmergency(customer, category)).body.data.request.id;
    await waitFor(async () => (await EmergencyRequest.findById(id)).candidates.length);

    // The real 60 s timer is already queued (and adding the same job again would be ignored: that is the
    // de-duplication). To avoid waiting a minute, replace it with the same job on a short delay.
    await (await scheduler.queue.getJob(`timeout-${id}-r0-a1`)).remove();
    await scheduler.enqueueTimeout({ requestId: id, round: 0, attempt: 1, delayMs: 300 });
    const next = await waitFor(
      async () => {
        const r = await EmergencyRequest.findById(id);
        return r.candidates[0].response === 'timeout' && r.dispatch.attempts >= 2 ? r : null;
      },
      { timeout: 15_000 },
    );
    expect(next.candidates[0].response).toBe('timeout');
    expect(next.dispatch.attempts).toBeGreaterThanOrEqual(2); // round 2 was dispatched by the queue (retry delay 1 s)
    expect(next.status).toBe('searching');
  });

  it('a failed job is retried with backoff and then succeeds', async () => {
    const name = `retry-${randomBytes(4).toString('hex')}`;
    const queue = new Queue(name, {
      connection: connections[0],
      prefix,
      defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, backoff: { type: 'exponential', delay: 200 } },
    });
    const attempts = [];
    const flaky = new Worker(
      name,
      async (job) => {
        attempts.push(job.attemptsMade);
        if (job.attemptsMade < 2) throw new Error('temporary failure');
        return 'done';
      },
      { connection: connections[1], prefix },
    );
    try {
      const job = await queue.add('flaky', {});
      await waitFor(async () => (await job.isCompleted()) || null, { timeout: 15_000 });
      expect(attempts).toEqual([0, 1, 2]); // failed twice, third attempt succeeded
    } finally {
      await flaky.close();
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
    }
  });

  it('a dispatch job that exhausts its retries ends the search instead of leaving the customer waiting', async () => {
    const category = await emergencyCategory();
    const customer = await customerWithAddress(app);
    const id = (await requestEmergency(customer, category)).body.data.request.id;
    worker.emit(
      'failed',
      { name: 'dispatch', attemptsMade: 5, opts: { attempts: 5 }, data: { requestId: id } },
      new Error('Redis hiccup'),
    );
    const ended = await waitFor(async () => {
      const r = await EmergencyRequest.findById(id);
      return r.status === 'no_worker_found' ? r : null;
    });
    expect(ended.activeKey).toBeUndefined();
  });

  it('shutdown waits for a running job to finish (no lost work)', async () => {
    const name = `drain-${randomBytes(4).toString('hex')}`;
    const queue = new Queue(name, { connection: connections[0], prefix });
    let finished = false;
    const slow = new Worker(
      name,
      async () => {
        await sleep(800);
        finished = true;
      },
      { connection: connections[1], prefix },
    );
    try {
      const job = await queue.add('slow', {});
      await waitFor(async () => (await job.isActive()) || null);
      await slow.close(); // what the server does on SIGTERM
      expect(finished).toBe(true);
      expect(await job.isCompleted()).toBe(true);
    } finally {
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
    }
  });

  it('reports queue statistics for admins', async () => {
    const stats = await scheduler.stats();
    expect(stats).toMatchObject({
      driver: 'bullmq',
      counts: expect.any(Object),
      recentFailures: expect.any(Array),
    });
    expect(makeEmergencyApp().scheduler.kind).toBe('memory');
  });
});
