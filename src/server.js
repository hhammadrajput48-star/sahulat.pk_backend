import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { assertRedisReachable, createBullConnection, createRedisClient } from './config/redis.js';
import { startEmergencyWorker } from './jobs/emergency.worker.js';
import { createBullScheduler } from './queues/scheduler.js';
import { createApp } from './app.js';
import { createSocketServer } from './sockets/index.js';

let server;
let io;
let redis;
let scheduler;
let worker;
let queueConnection;
let workerConnection;
let shuttingDown = false;

async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, 'Shutting down');

  const forceExit = setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  try {
    // Stop taking new jobs first; close() waits for jobs that are already running to finish.
    if (worker) await worker.close();
    if (io) await new Promise((resolve) => io.close(resolve));
    if (server) await new Promise((resolve) => server.close(resolve));
    if (scheduler) await scheduler.close();
    await Promise.all(
      [queueConnection, workerConnection, redis].filter(Boolean).map((c) => c.quit()),
    );
    await disconnectDatabase();
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    exitCode = 1;
  }
  process.exit(exitCode);
}

async function main() {
  await connectDatabase();

  redis = createRedisClient();
  redis.on('error', (err) => logger.error({ err }, 'Redis error'));
  await assertRedisReachable(redis);
  logger.info('Redis connected');
  if (env.isProd && env.VIRUS_SCAN === 'off')
    logger.warn('UPLOADS ARE NOT VIRUS-SCANNED (ALLOW_UNSCANNED_UPLOADS=true). Testing only: do not use with real customers.');

  // Background jobs (emergency dispatch, notifications). BullMQ needs its own Redis connections.
  queueConnection = createBullConnection();
  queueConnection.on('error', (err) => logger.error({ err }, 'Queue Redis error'));
  scheduler = createBullScheduler({ connection: queueConnection });
  if (env.RUN_WORKERS) {
    workerConnection = createBullConnection();
    workerConnection.on('error', (err) => logger.error({ err }, 'Worker Redis error'));
    await scheduler.ensureSweeper();
    worker = startEmergencyWorker({ connection: workerConnection, scheduler });
    logger.info('Background worker started');
  }

  server = http.createServer(createApp({ redis, emergencyScheduler: scheduler }));
  io = createSocketServer(server);
  server.listen(env.PORT, () =>
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Server listening'),
  );
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException', 1);
});

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  shutdown('startupFailure', 1);
});
