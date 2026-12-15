import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { registerChatEvents } from '../modules/chats/chats.socket.js';
import { authenticateHandshake, sessionStillValid } from './auth.js';
import { createEventLimiter } from './eventLimiter.js';
import { setIo, userRoom } from './realtime.js';

// Creates the Socket.IO server on the same HTTP server as the API.
//  - every connection must carry a valid login (checked like an HTTP request);
//  - the browser Origin must be one of CLIENT_URL (blocks cross-site WebSocket hijacking);
//  - the server alone decides which rooms a socket is in: only its own "user:<id>" room;
//  - every event re-checks the session, is rate limited, and has its payload validated.
// `deps` lets tests replace the login check.
export function createSocketServer(httpServer, deps = {}) {
  const authenticate = deps.authenticate ?? authenticateHandshake;
  const stillValid = deps.sessionStillValid ?? sessionStillValid;
  const limiter = deps.limiter ?? createEventLimiter();

  const io = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 16 * 1024, // events are small JSON messages; images go through the HTTP upload route
    cors: { origin: env.CLIENT_URL, credentials: true, methods: ['GET', 'POST'] },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (origin && !env.CLIENT_URL.includes(origin)) return callback('Origin not allowed', false);
      return callback(null, true);
    },
  });

  io.use(async (socket, next) => {
    try {
      const { user, tokenVersion, expiresAt } = await authenticate(socket.handshake);
      socket.data = { user, tokenVersion, expiresAt };
      next();
    } catch {
      next(new Error('UNAUTHORIZED')); // never reveal why
    }
  });

  io.on('connection', (socket) => {
    socket.join(userRoom(socket.data.user.id));
    logger.debug({ userId: socket.data.user.id }, 'Socket connected');

    // Wraps every client event: session check -> rate limit -> validation -> handler -> acknowledgement.
    const handle = (event, schema, handler) => {
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (!(await stillValid(socket.data))) {
            socket.emit('session:expired');
            socket.disconnect(true);
            return;
          }
          const verdict = limiter.check(socket);
          if (verdict === 'abusive') {
            socket.disconnect(true);
            return;
          }
          if (verdict === 'limited') {
            reply({ ok: false, code: 'RATE_LIMITED', message: 'Too many requests, slow down' });
            return;
          }
          const parsed = schema.safeParse(payload);
          if (!parsed.success) {
            reply({
              ok: false,
              code: 'VALIDATION_ERROR',
              message: parsed.error.issues[0]?.message ?? 'Invalid data',
            });
            return;
          }
          reply({ ok: true, data: await handler(socket.data.user, parsed.data) });
        } catch (err) {
          if (!err?.isOperational) logger.error({ err, event }, 'Socket handler failed');
          reply({
            ok: false,
            code: err?.code ?? 'ERROR',
            message: err?.isOperational ? err.message : 'Something went wrong',
          });
        }
      });
    };
    registerChatEvents(handle);
  });

  setIo(io);
  return io;
}
