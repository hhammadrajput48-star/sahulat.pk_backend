import mongoose from 'mongoose';
import {
  BOOKING_STATUS,
  CHAT_TYPE,
  PARTICIPANT_STATUS,
  PROJECT_STATUS,
} from '../../config/enums.js';
import { Booking, Chat, Project } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';

// Who may use a chat is ALWAYS read from the booking / project itself (the source of truth), never from
// the chat's own participant list. So a worker removed from a project loses chat access immediately.
export async function membersOf(chat) {
  if (chat.type === CHAT_TYPE.BOOKING) {
    const b = await Booking.findById(chat.booking).select('customer worker status').lean();
    if (!b) return { userIds: [], closed: true };
    return {
      userIds: [b.customer, b.worker].filter(Boolean).map(String),
      closed: [BOOKING_STATUS.CANCELLED, BOOKING_STATUS.EXPIRED].includes(b.status),
    };
  }
  const p = await Project.findById(chat.project).select('customer participants status').lean();
  if (!p) return { userIds: [], closed: true };
  const workers = p.participants
    .filter((x) => x.status === PARTICIPANT_STATUS.ACTIVE)
    .map((x) => String(x.user));
  return {
    userIds: [String(p.customer), ...workers],
    closed: [PROJECT_STATUS.CANCELLED, PROJECT_STATUS.DRAFT].includes(p.status),
  };
}

// Returns the chat, its current members and the time this user joined. Non-members get "not found".
export async function chatAccess(userId, chatId) {
  const chat = await Chat.findById(chatId);
  if (!chat) throw AppError.notFound('Chat not found');
  const { userIds, closed } = await membersOf(chat);
  if (!userIds.includes(String(userId))) throw AppError.notFound('Chat not found');

  let since = chat.memberSince?.get(String(userId));
  if (!since) {
    // First time this member opens the chat: remember it, so older messages stay hidden from them.
    since = new Date();
    await Chat.updateOne(
      { _id: chat._id, [`memberSince.${userId}`]: mongoose.trusted({ $exists: false }) },
      { $set: { [`memberSince.${userId}`]: since }, $addToSet: { participants: userId } },
    );
    const fresh = await Chat.findById(chat._id).select('memberSince');
    since = fresh?.memberSince?.get(String(userId)) ?? since;
  }
  return { chat, members: userIds, closed, since };
}
