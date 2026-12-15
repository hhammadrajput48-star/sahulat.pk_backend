import mongoose from 'mongoose';
import { CHAT_TYPE, values } from '../config/enums.js';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// A chat belongs to exactly one booking or project. Only listed participants may read it or join its
// socket room; membership is always checked on the server.
const chatSchema = new mongoose.Schema(
  {
    type: { type: String, enum: values(CHAT_TYPE), required: true, immutable: true },
    booking: ref('Booking', { immutable: true }),
    project: ref('Project', { immutable: true }),
    participants: {
      type: [ref('User')],
      validate: {
        validator: (a) => a.length >= 2 && a.length <= 50,
        message: 'A chat needs between 2 and 50 participants',
      },
    },
    lastMessage: {
      sender: ref('User'),
      preview: { type: String, maxlength: 120 },
      at: Date,
    },
    unreadCounts: { type: Map, of: Number, default: undefined },
    // When each member first saw this chat: people added later (a new worker) never see older messages.
    memberSince: { type: Map, of: Date, default: undefined },
    isClosed: { type: Boolean, default: false },
  },
  schemaOptions(),
);

chatSchema.pre('validate', function () {
  const hasBooking = Boolean(this.booking);
  const hasProject = Boolean(this.project);
  if (hasBooking === hasProject)
    this.invalidate('type', 'A chat must belong to exactly one booking or project');
  if (this.type === CHAT_TYPE.BOOKING && !hasBooking)
    this.invalidate('booking', 'Booking chats need a booking');
  if (this.type === CHAT_TYPE.PROJECT && !hasProject)
    this.invalidate('project', 'Project chats need a project');
});

chatSchema.index(
  { booking: 1 },
  { unique: true, partialFilterExpression: { booking: { $exists: true } } },
);
chatSchema.index(
  { project: 1 },
  { unique: true, partialFilterExpression: { project: { $exists: true } } },
);
chatSchema.index({ participants: 1, 'lastMessage.at': -1 });
chatSchema.plugin(preventHardDelete);

export const Chat = defineModel('Chat', chatSchema);
