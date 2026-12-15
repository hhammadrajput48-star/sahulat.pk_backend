import { Worker } from 'bullmq';
import { logger } from '../config/logger.js';
import {
  failDispatch,
  processDispatch,
  processNotify,
  processSweep,
  processTimeout,
} from '../modules/emergency/emergency.dispatch.js';
import { createNotification } from '../modules/notifications/notifications.service.js';
import { EMERGENCY_QUEUE } from '../queues/scheduler.js';

// Maps a BullMQ job to the (idempotent) function that handles it.
export async function runEmergencyJob(job, deps) {
  switch (job.name) {
    case 'dispatch':
      return processDispatch(job.data, deps);
    case 'timeout':
      return processTimeout(job.data, deps);
    case 'notify':
      return processNotify(job.data, { createNotification });
    case 'sweep':
      return processSweep(deps);
    default:
      throw new Error(`Unknown emergency job: ${job.name}`);
  }
}

export function startEmergencyWorker({ connection, prefix, scheduler, concurrency = 5 }) {
  const worker = new Worker(EMERGENCY_QUEUE, (job) => runEmergencyJob(job, { scheduler }), {
    connection,
    concurrency,
    ...(prefix ? { prefix } : {}),
  });

  worker.on('error', (err) => logger.error({ err }, 'Emergency worker error'));
  worker.on('failed', async (job, err) => {
    logger.error(
      { err, jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade },
      'Emergency job failed',
    );
    const exhausted = job && job.attemptsMade >= (job.opts?.attempts ?? 1);
    if (exhausted && job.name === 'dispatch') {
      await failDispatch(job.data.requestId, scheduler).catch((e) =>
        logger.error({ err: e }, 'failDispatch failed'),
      );
    }
  });
  return worker;
}
