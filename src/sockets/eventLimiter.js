// Fixed-window limiter, one per socket, in memory. Realtime events are cheap to send, so each socket gets
// a small allowance; a socket that keeps hammering is disconnected.
export function createEventLimiter({ limit = 30, windowMs = 10_000, hardFactor = 4 } = {}) {
  const state = new WeakMap();
  return {
    // returns 'ok' | 'limited' | 'abusive'
    check(socket, now = Date.now()) {
      let s = state.get(socket);
      if (!s || now - s.start >= windowMs) {
        s = { start: now, count: 0 };
        state.set(socket, s);
      }
      s.count += 1;
      if (s.count > limit * hardFactor) return 'abusive';
      return s.count > limit ? 'limited' : 'ok';
    },
  };
}
