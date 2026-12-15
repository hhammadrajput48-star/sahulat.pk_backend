import mongoose from 'mongoose';
import { CONVERSATION_STATUS, values } from '../config/enums.js';
import { defineModel, maxItems, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 4000 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// Voice/text booking assistant session. Transcript text is sensitive: it is excluded from queries by
// default and from JSON output, and the whole record is deleted automatically at purgeAt.
const aiConversationSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    channel: { type: String, enum: ['voice', 'text'], default: 'voice' },
    status: {
      type: String,
      enum: values(CONVERSATION_STATUS),
      default: CONVERSATION_STATUS.ACTIVE,
    },
    consent: {
      givenAt: Date,
      policyVersion: { type: String, maxlength: 30 },
    },
    messages: { type: [messageSchema], select: false, validate: maxItems(200) },
    bookingDraft: {
      category: ref('Category'),
      description: { type: String, trim: true, maxlength: 2000 },
      address: ref('Address'),
      preferredSchedule: { type: String, trim: true, maxlength: 200 },
      budgetPaisa: paisa(),
    },
    draftConfirmedAt: Date,
    booking: ref('Booking'),
    usage: {
      inputTokens: { type: Number, min: 0, default: 0, validate: Number.isInteger },
      outputTokens: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    },
    // Retention policy: the document is removed automatically by a TTL index.
    purgeAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    },
  },
  schemaOptions({ hide: ['messages'] }),
);

aiConversationSchema.pre('validate', function () {
  // A booking may exist only after the customer has explicitly confirmed the draft.
  if (this.booking && !this.draftConfirmedAt) {
    this.invalidate(
      'booking',
      'A booking can only be created after the customer confirms the draft',
    );
  }
});

aiConversationSchema.index({ customer: 1, createdAt: -1 });
aiConversationSchema.index({ status: 1, updatedAt: -1 });
aiConversationSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
aiConversationSchema.plugin(preventHardDelete);

export const AIConversation = defineModel('AIConversation', aiConversationSchema);
