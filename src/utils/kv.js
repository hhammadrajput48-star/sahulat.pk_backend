// Small key-value interface (with expiry) for short-lived security state: OTP hashes, attempt counters,
// resend cool-downs. Redis in production/dev, an in-memory implementation for tests.

export function createRedisKv(redis, prefix = 'hsp:') {
  const k = (key) => `${prefix}${key}`;
  return {
    get: (key) => redis.get(k(key)),
    set: async (key, value, ttlSeconds) => {
      await redis.set(k(key), value, 'EX', ttlSeconds);
    },
    del: async (key) => {
      await redis.del(k(key));
    },
    // Atomic increment; the expiry is set when the counter is created.
    incr: async (key, ttlSeconds) => {
      const count = await redis.incr(k(key));
      if (count === 1) await redis.expire(k(key), ttlSeconds);
      return count;
    },
    ttl: (key) => redis.ttl(k(key)),
  };
}

export function createMemoryKv(now = () => Date.now()) {
  const store = new Map();
  const live = (key) => {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      store.delete(key);
      return null;
    }
    return entry;
  };
  return {
    get: async (key) => live(key)?.value ?? null,
    set: async (key, value, ttlSeconds) => {
      store.set(key, { value: String(value), expiresAt: now() + ttlSeconds * 1000 });
    },
    del: async (key) => {
      store.delete(key);
    },
    incr: async (key, ttlSeconds) => {
      const entry = live(key);
      if (!entry) {
        store.set(key, { value: '1', expiresAt: now() + ttlSeconds * 1000 });
        return 1;
      }
      entry.value = String(Number(entry.value) + 1);
      return Number(entry.value);
    },
    ttl: async (key) => {
      const entry = live(key);
      return entry ? Math.max(1, Math.ceil((entry.expiresAt - now()) / 1000)) : -2;
    },
  };
}
