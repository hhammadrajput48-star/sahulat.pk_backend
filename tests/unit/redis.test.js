import { describe, it, expect } from 'vitest';
import { createRedisClient, assertRedisReachable } from '../../src/config/redis.js';

describe('redis helpers', () => {
  it('creates a client without connecting when lazyConnect is set', async () => {
    const client = createRedisClient({ lazyConnect: true });
    expect(client.status).toBe('wait');
    client.disconnect();
  });

  it('assertRedisReachable rejects when ping hangs', async () => {
    const hanging = { ping: () => new Promise(() => {}) };
    await expect(assertRedisReachable(hanging, 50)).rejects.toThrow(/did not respond/);
  });

  it('assertRedisReachable resolves when ping succeeds', async () => {
    await expect(assertRedisReachable({ ping: async () => 'PONG' }, 50)).resolves.toBeUndefined();
  });
});
