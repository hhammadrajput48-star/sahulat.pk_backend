import mongoose from 'mongoose';
import { CONVERSATION_STATUS as CS } from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { getAiProvider } from '../../integrations/ai/index.js';
import { AIConversation, Address, Category } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { assertDailyQuota } from '../ai/ai.quota.js';
import { createBooking } from '../bookings/bookings.service.js';
import { CONSENT_POLICY_VERSION } from './voice.validators.js';

const MAX_USER_TURNS = 40;
const notFound = () => AppError.notFound('Conversation not found');

export async function startConversation(userId, { channel }) {
  await assertDailyQuota(userId);
  getAiProvider(); // fail early with AI_NOT_CONFIGURED
  return AIConversation.create({
    customer: userId,
    channel,
    consent: { givenAt: new Date(), policyVersion: CONSENT_POLICY_VERSION },
  });
}

export async function listConversations(userId, { page, limit }) {
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    AIConversation.find({ customer: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AIConversation.countDocuments({ customer: userId }),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// Transcript text is only loaded when the owner asks for it.
export async function getConversation(userId, id, { transcript = false } = {}) {
  const query = AIConversation.findOne({ _id: id, customer: userId });
  const doc = await (transcript ? query.select('+messages') : query);
  if (!doc) throw notFound();
  return doc;
}

// A draft can only be confirmed once the service, address, a description and a preferred time are all known.
// Phone calls never hear or choose a street address (the caller is only identified by caller ID, which can be
// faked), so for them the address is picked later, in the app, when the customer confirms.
const isComplete = (d, { needAddress = true } = {}) =>
  Boolean(
    d.category && (d.address || !needAddress) && d.description?.length >= 10 && d.preferredSchedule,
  );

// Only the customer's own data is shown to the AI, and only labels (never exact street addresses).
async function buildContext(userId, draft, { withAddresses = true } = {}) {
  const [categories, addresses] = await Promise.all([
    Category.find({ isActive: true }).select('name').limit(60).lean(),
    withAddresses
      ? Address.find({ user: userId, deletedAt: null }).select('label area').limit(10).lean()
      : [],
  ]);
  return {
    categories: categories.map((c) => ({ id: String(c._id), name: c.name })),
    addresses: addresses.map((a) => ({ id: String(a._id), label: `${a.label} - ${a.area}` })),
    draft: {
      categoryId: draft.category ? String(draft.category) : null,
      addressId: draft.address ? String(draft.address) : null,
      description: draft.description ?? null,
      preferredSchedule: draft.preferredSchedule ?? null,
      budgetPaisa: draft.budgetPaisa ?? null,
    },
  };
}

// The AI only SUGGESTS draft values. Each one is checked against the database before it is kept.
async function applyDraft(userId, current, proposed) {
  const next = {
    category: current.category,
    address: current.address,
    description: current.description,
    preferredSchedule: current.preferredSchedule,
    budgetPaisa: current.budgetPaisa,
  };
  if (
    proposed.categoryId &&
    (await Category.exists({ _id: proposed.categoryId, isActive: true }))
  ) {
    next.category = proposed.categoryId;
  }
  if (
    proposed.addressId &&
    (await Address.exists({ _id: proposed.addressId, user: userId, deletedAt: null }))
  ) {
    next.address = proposed.addressId;
  }
  const strip = (t) => t.replace(/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (proposed.description) next.description = strip(proposed.description);
  if (proposed.preferredSchedule) next.preferredSchedule = strip(proposed.preferredSchedule);
  if (proposed.budgetPaisa !== null && proposed.budgetPaisa !== undefined) {
    next.budgetPaisa = proposed.budgetPaisa;
  }
  return next;
}

export async function sendTurn(userId, id, text, { channel = 'app' } = {}) {
  const phone = channel === 'phone';
  const convo = await getConversation(userId, id, { transcript: true });
  if (![CS.ACTIVE, CS.AWAITING_CONFIRMATION].includes(convo.status)) {
    throw AppError.conflict('This conversation has ended', { code: 'CONVERSATION_CLOSED' });
  }
  if (convo.messages.filter((m) => m.role === 'user').length >= MAX_USER_TURNS) {
    throw AppError.conflict('This conversation is too long, please start a new one', {
      code: 'CONVERSATION_TOO_LONG',
    });
  }
  const provider = getAiProvider();
  const messages = [
    ...convo.messages.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: text },
  ];
  let result;
  try {
    result = await provider.voiceTurn({
      messages,
      context: await buildContext(userId, convo.bookingDraft ?? {}, { withAddresses: !phone }),
    });
  } catch (err) {
    logger.error({ err, conversationId: id }, 'AI voice turn failed');
    throw err?.isOperational
      ? err
      : AppError.serviceUnavailable('The assistant is not available right now', {
          code: 'AI_UNAVAILABLE',
        });
  }

  const draft = await applyDraft(
    userId,
    convo.bookingDraft ?? {},
    phone ? { ...result.draft, addressId: null } : result.draft,
  );
  const status = isComplete(draft, { needAddress: !phone }) ? CS.AWAITING_CONFIRMATION : CS.ACTIVE;
  const updated = await AIConversation.findOneAndUpdate(
    {
      _id: id,
      customer: userId,
      status: mongoose.trusted({ $in: [CS.ACTIVE, CS.AWAITING_CONFIRMATION] }),
    },
    {
      $push: {
        messages: {
          $each: [
            { role: 'user', content: text },
            { role: 'assistant', content: result.reply },
          ],
        },
      },
      $set: { bookingDraft: draft, status },
      $inc: {
        'usage.inputTokens': result.usage.inputTokens,
        'usage.outputTokens': result.usage.outputTokens,
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated)
    throw AppError.conflict('This conversation has ended', { code: 'CONVERSATION_CLOSED' });
  return { reply: result.reply, conversation: updated };
}

// The ONLY place a booking is created from a conversation, and only when the customer presses confirm.
export async function confirmConversation(userId, id, { addressId } = {}) {
  const convo = await getConversation(userId, id);
  const draft = { ...(convo.bookingDraft?.toObject?.() ?? convo.bookingDraft ?? {}) };
  // A phone-made draft has no address yet: the customer chooses one of their own now.
  if (!draft.address && addressId) {
    if (!(await Address.exists({ _id: addressId, user: userId, deletedAt: null }))) {
      throw AppError.unprocessable('Validation failed', [
        { field: 'addressId', message: 'Choose one of your saved addresses' },
      ]);
    }
    draft.address = addressId;
  }
  if (convo.status !== CS.AWAITING_CONFIRMATION || !isComplete(draft)) {
    throw AppError.conflict('The booking details are not complete yet', {
      code: 'DRAFT_INCOMPLETE',
    });
  }
  // Claim the conversation first, so a double click can never create two bookings.
  const claimed = await AIConversation.findOneAndUpdate(
    {
      _id: id,
      customer: userId,
      status: CS.AWAITING_CONFIRMATION,
      booking: mongoose.trusted({ $exists: false }),
    },
    {
      $set: {
        status: CS.CONFIRMED,
        draftConfirmedAt: new Date(),
        ...(draft.address ? { 'bookingDraft.address': draft.address } : {}),
      },
    },
    { returnDocument: 'after' },
  );
  if (!claimed) throw AppError.conflict('Already confirmed', { code: 'ALREADY_CONFIRMED' });

  const category = await Category.findById(draft.category).select('name').lean();
  try {
    const booking = await createBooking(userId, {
      categoryId: draft.category,
      addressId: draft.address,
      title: `${category?.name ?? 'Service'} request`.slice(0, 150),
      description: [
        draft.description,
        draft.preferredSchedule ? `Preferred time: ${draft.preferredSchedule}` : '',
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2000),
      isFlexibleSchedule: true,
      ...(draft.budgetPaisa !== undefined ? { budgetPaisa: draft.budgetPaisa } : {}),
    });
    const done = await AIConversation.findOneAndUpdate(
      { _id: id },
      { $set: { booking: booking._id } },
      { returnDocument: 'after' },
    );
    return { conversation: done, booking };
  } catch (err) {
    // Booking failed (e.g. open-booking limit): let the customer try again.
    await AIConversation.updateOne(
      { _id: id },
      { $set: { status: CS.AWAITING_CONFIRMATION }, $unset: { draftConfirmedAt: 1 } },
    );
    throw err;
  }
}

export async function cancelConversation(userId, id) {
  const doc = await AIConversation.findOneAndUpdate(
    {
      _id: id,
      customer: userId,
      status: mongoose.trusted({ $in: [CS.ACTIVE, CS.AWAITING_CONFIRMATION] }),
    },
    { $set: { status: CS.ABANDONED } },
    { returnDocument: 'after' },
  );
  if (!doc) {
    await getConversation(userId, id);
    throw AppError.conflict('This conversation has already ended', { code: 'CONVERSATION_CLOSED' });
  }
  return doc;
}

// Deletion on request: the transcript is erased now (it would otherwise be purged automatically after 90 days).
export async function deleteTranscript(userId, id) {
  const doc = await AIConversation.findOneAndUpdate(
    { _id: id, customer: userId },
    { $set: { messages: [] } },
    { returnDocument: 'after' },
  );
  if (!doc) throw notFound();
  return doc;
}
