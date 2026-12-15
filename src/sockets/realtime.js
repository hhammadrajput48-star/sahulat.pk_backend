// The one place the rest of the app talks to connected browsers. Every user has a private room
// "user:<id>" that ONLY the server puts them in (clients can never join rooms), so an event sent to
// that room can only reach that user's own sockets. If no socket server is running (tests, scripts,
// a separate worker process) every call quietly does nothing.
let io = null;

export const setIo = (instance) => {
  io = instance;
};
export const getIo = () => io;
export const userRoom = (userId) => `user:${userId}`;

export function emitToUser(userId, event, payload) {
  io?.to(userRoom(userId)).emit(event, payload);
}

export function emitToUsers(userIds, event, payload) {
  if (!io) return;
  for (const id of new Set(userIds.map(String))) io.to(userRoom(id)).emit(event, payload);
}
