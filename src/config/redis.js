import { Redis } from 'ioredis';
import { env } from './env.js';

export function createRedisClient(options = {}) {
  return new Redis(env.REDIS_URL, { connectTimeout: 10_000, ...options });
}

// BullMQ workers/queues (Phase 5+) need maxRetriesPerRequest: null.
export const createBullConnection = () => createRedisClient({ maxRetriesPerRequest: null });

export async function assertRedisReachable(client, timeoutMs = 10_000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not respond in time')), timeoutMs);
  });
  try {
    await Promise.race([client.ping(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
