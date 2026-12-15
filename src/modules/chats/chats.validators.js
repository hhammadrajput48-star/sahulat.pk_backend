import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema, safeText } from '../../validators/common.js';

export const bookingChatParams = z.strictObject({ bookingId: objectIdSchema });
export const projectChatParams = z.strictObject({ projectId: objectIdSchema });
export const listChatsQuery = paginationQuerySchema;

export const messagesQuery = z.strictObject({
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const clientMessageId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Invalid message id');

export const sendMessageBody = z.strictObject({
  body: safeText({ max: 2000 }),
  clientMessageId,
});

// socket events
export const socketSendSchema = z.strictObject({
  chatId: objectIdSchema,
  body: safeText({ max: 2000 }),
  clientMessageId,
});
export const socketChatSchema = z.strictObject({ chatId: objectIdSchema });
