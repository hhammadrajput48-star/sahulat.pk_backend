import mongoose from 'mongoose';
import { MESSAGE_TYPE, values } from '../config/enums.js';
import { defineModel, fileRefSchema, ref, schemaOptions } from './plugins/fields.js';

const chatMessageSchema = new mongoose.Schema(
  {
    chat: ref('Chat', { required: true, immutable: true }),
    sender: ref('User', { immutable: true }), // empty for system messages
    type: { type: String, enum: values(MESSAGE_TYPE), default: MESSAGE_TYPE.TEXT },
    // Stored as plain text; sanitized in the service layer and escaped by the client when rendered.
    body: { type: String, trim: true, maxlength: 2000 },
    attachment: fileRefSchema,
    // Client-generated id so a message re-sent after a network drop is stored only once.
    clientMessageId: { type: String, minlength: 8, maxlength: 64 },
    readBy: {
      type: [
        {
          _id: false,
          user: ref('User', { required: true }),
          at: { type: Date, default: Date.now },
        },
      ],
      default: undefined,
    },
    deletedAt: Date,
  },
  schemaOptions(),
);

chatMessageSchema.pre('validate', function () {
  if (this.type === MESSAGE_TYPE.TEXT && !this.body)
    this.invalidate('body', 'Text messages need a body');
  if (this.type === MESSAGE_TYPE.IMAGE && !this.attachment)
    this.invalidate('attachment', 'Image messages need an attachment');
  if (this.type !== MESSAGE_TYPE.SYSTEM && !this.sender)
    this.invalidate('sender', 'Messages need a sender');
});

chatMessageSchema.index({ chat: 1, createdAt: -1 });
chatMessageSchema.index(
  { chat: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: 'string' } } },
);

export const ChatMessage = defineModel('ChatMessage', chatMessageSchema);
