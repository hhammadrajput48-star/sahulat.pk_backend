import * as service from './chats.service.js';
import { presentMessage } from './chats.presenter.js';
import { socketChatSchema, socketSendSchema } from './chats.validators.js';

// Client -> server events. Rooms are never joined by clients: the server delivers to each member's own
// "user:<id>" room after checking membership against the booking/project in the database.
export function registerChatEvents(handle) {
  handle('message:send', socketSendSchema, async (user, { chatId, body, clientMessageId }) => {
    const { message, duplicate } = await service.sendMessage(user.id, chatId, {
      body,
      clientMessageId,
    });
    return { message: presentMessage(message), duplicate };
  });
  handle('chat:read', socketChatSchema, async (user, { chatId }) => {
    await service.markRead(user.id, chatId);
    return {};
  });
  handle('chat:typing', socketChatSchema, async (user, { chatId }) => {
    await service.typing(user.id, chatId);
    return {};
  });
}
