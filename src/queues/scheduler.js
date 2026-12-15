import { Queue } from 'bullmq';

export const EMERGENCY_QUEUE = 'emergency';

// Defaults for every job: retry with exponential backoff, keep a short history, keep failures for a week.
export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
});

// Job ids are deterministic ("dispatch-<request>-r<round>-a<attempt>"): adding the same job twice creates it
// only once, which is what makes scheduling idempotent. BullMQ forbids ":" in custom ids.
const ids = {
  dispatch: ({ requestId, round, attempt }) => `dispatch-${requestId}-r${round}-a${attempt}`,
  timeout: ({ requestId, round, attempt }) => `timeout-${requestId}-r${round}-a${attempt}`,
  notify: ({ dedupeKey }) => `notify-${dedupeKey}`,
};

function api(add) {
  return {
    enqueueDispatch: ({ requestId, round, attempt, delayMs = 0 }) =>
      add(
        'dispatch',
        { requestId: String(requestId), round, attempt },
        ids.dispatch({ requestId, round, attempt }),
        delayMs,
      ),
    enqueueTimeout: ({ requestId, round, attempt, delayMs }) =>
      add(
        'timeout',
        { requestId: String(requestId), round, attempt },
        ids.timeout({ requestId, round, attempt }),
        delayMs,
      ),
    enqueueNotification: ({ dedupeKey, ...data }) =>
      add('notify', { ...data, userId: String(data.userId) }, ids.notify({ dedupeKey }), 0, {
        attempts: 5,
      }),
  };
}

// Production scheduler: real BullMQ queue on Redis.
export function createBullScheduler({ connection, prefix }) {
  const queue = new Queue(EMERGENCY_QUEUE, {
    connection,
    ...(prefix ? { prefix } : {}),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  const add = async (name, data, jobId, delayMs = 0, options = {}) => {
    await queue.add(name, data, { jobId, delay: delayMs, ...options });
  };

  return {
    kind: 'bullmq',
    queue,
    ...api(add),
    // Safety net: a repeatable job that rescues requests whose jobs were lost (see processSweep).
    ensureSweeper: () =>
      queue.upsertJobScheduler('emergency-sweep', { every: 60_000 }, { name: 'sweep', data: {} }),
    async stats() {
      const counts = await queue.getJobCounts(
        'waiting',
        'active',
        'delayed',
        'completed',
        'failed',
      );
      const failed = await queue.getFailed(0, 19);
      return {
        driver: 'bullmq',
        counts,
        recentFailures: failed.map((job) => ({
          id: job.id,
          name: job.name,
          attemptsMade: job.attemptsMade,
          failedReason: String(job.failedReason ?? '').slice(0, 300),
          requestId: job.data?.requestId,
        })),
      };
    },
    close: () => queue.close(),
  };
}

// In-memory scheduler used by tests (and when no Redis queue is configured): records jobs, applies the same
// de-duplication, and lets tests run them deterministically instead of waiting for timers.
export function createMemoryScheduler() {
  const jobs = [];
  const seen = new Set();
  const add = async (name, data, jobId, delayMs = 0) => {
    if (seen.has(jobId)) return;
    seen.add(jobId);
    jobs.push({ name, data, jobId, delayMs });
  };
  return {
    kind: 'memory',
    jobs,
    ...api(add),
    ensureSweeper: async () => {},
    // Forget every job and every job id, like wiping Redis.
    reset() {
      jobs.length = 0;
      seen.clear();
    },
    take(name) {
      const taken = jobs.filter((j) => j.name === name);
      for (const job of taken) jobs.splice(jobs.indexOf(job), 1);
      return taken;
    },
    stats: async () => ({ driver: 'memory', counts: { waiting: jobs.length }, recentFailures: [] }),
    close: async () => {},
  };
}
