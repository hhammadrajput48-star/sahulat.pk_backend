import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { BOOKING_STATUS, CHAT_TYPE, MESSAGE_TYPE, PARTICIPANT_STATUS } from '../../config/enums.js';
import { Booking, Chat, ChatMessage, Project, User } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { emitToUsers } from '../../sockets/realtime.js';
import { IMAGE_MIMES, processUpload, removeStored } from '../files/files.service.js';
import { findProjectFor } from '../projects/projects.access.js';
import { chatAccess } from './chats.access.js';
import { presentMessage } from './chats.presenter.js';

const duplicateKey = (err) => err?.code === 11000;

// People who are in the booking/project when the chat is created see its whole history.
const startingMembers = (ids) => new Map(ids.map((id) => [String(id), new Date()]));

async function findOrCreate(filter, create) {
  const existing = await Chat.findOne(filter);
  if (existing) return existing;
  try {
    return await Chat.create(create);
  } catch (err) {
    if (!duplicateKey(err)) throw err;
    return Chat.findOne(filter); // somebody created it a moment ago
  }
}

// ---- opening a chat (created lazily the first time somebody needs it) --------------------------------

export async function ensureBookingChat(userId, bookingId) {
  const booking = await Booking.findById(bookingId).select('customer worker status').lean();
  const isMember =
    booking && [String(booking.customer), String(booking.worker ?? '')].includes(String(userId));
  if (!isMember) throw AppError.notFound('Booking not found');
  if (!booking.worker) {
    throw AppError.conflict('Chat opens once a worker is assigned to this booking', {
      code: 'NO_WORKER_YET',
    });
  }
  if ([BOOKING_STATUS.CANCELLED, BOOKING_STATUS.EXPIRED].includes(booking.status)) {
    throw AppError.conflict('This booking is closed', { code: 'CHAT_CLOSED' });
  }
  const chat = await findOrCreate(
    { booking: bookingId },
    {
      type: CHAT_TYPE.BOOKING,
      booking: bookingId,
      participants: [booking.customer, booking.worker],
      memberSince: startingMembers([booking.customer, booking.worker]),
    },
  );
  await chatAccess(userId, chat._id); // records memberSince for this user
  return Chat.findById(chat._id);
}

export async function ensureProjectChat(userId, projectId) {
  const { project } = await findProjectFor(userId, projectId);
  const workers = project.participants
    .filter((p) => p.status === PARTICIPANT_STATUS.ACTIVE)
    .map((p) => p.user);
  if (workers.length < 1) {
    throw AppError.conflict('Chat opens once a worker joins this project', {
      code: 'NO_WORKER_YET',
    });
  }
  const chat = await findOrCreate(
    { project: projectId },
    {
      type: CHAT_TYPE.PROJECT,
      project: projectId,
      participants: [project.customer, ...workers],
      memberSince: startingMembers([project.customer, ...workers]),
    },
  );
  await chatAccess(userId, chat._id);
  return Chat.findById(chat._id);
}

// ---- listing ---------------------------------------------------------------------------------------

export async function listChats(userId, { page, limit }) {
  // Only chats whose booking/project still includes this user.
  const [bookings, projects] = await Promise.all([
    Booking.find({ $or: [{ customer: userId }, { worker: userId }] })
      .select('_id')
      .limit(2000)
      .lean(),
    Project.find({
      $or: [
        { customer: userId },
        {
          participants: mongoose.trusted({
            $elemMatch: { user: userId, status: PARTICIPANT_STATUS.ACTIVE },
          }),
        },
      ],
    })
      .select('_id')
      .limit(2000)
      .lean(),
  ]);
  const filter = {
    $or: [
      { booking: mongoose.trusted({ $in: bookings.map((b) => b._id) }) },
      { project: mongoose.trusted({ $in: projects.map((p) => p._id) }) },
    ],
  };
  const { skip } = toPagination({ page, limit });
  const [chats, total] = await Promise.all([
    Chat.find(filter).sort({ 'lastMessage.at': -1, _id: -1 }).skip(skip).limit(limit),
    Chat.countDocuments(filter),
  ]);
  const ids = [...new Set(chats.flatMap((c) => c.participants.map(String)))];
  const users = await User.find({ _id: mongoose.trusted({ $in: ids }) })
    .select('fullName')
    .lean();
  const names = new Map(users.map((u) => [String(u._id), u.fullName]));
  return { items: chats, names, meta: pageMeta({ page, limit, total }) };
}

// ---- messages --------------------------------------------------------------------------------------

export async function listMessages(userId, chatId, { before, limit }) {
  const { since } = await chatAccess(userId, chatId);
  const filter = {
    chat: chatId,
    createdAt: mongoose.trusted({ $gte: since }),
    deletedAt: mongoose.trusted({ $exists: false }),
    ...(before ? { _id: mongoose.trusted({ $lt: before }) } : {}),
  };
  const rows = await ChatMessage.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return {
    items,
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
}

async function afterMessage(chat, members, message, senderId) {
  const others = members.filter((id) => id !== String(senderId));
  const preview = message.type === MESSAGE_TYPE.IMAGE ? 'Photo' : message.body.slice(0, 120);
  await Chat.updateOne(
    { _id: chat._id },
    {
      $set: { lastMessage: { sender: senderId, preview, at: message.createdAt } },
      ...(others.length
        ? { $inc: Object.fromEntries(others.map((id) => [`unreadCounts.${id}`, 1])) }
        : {}),
    },
  );
  emitToUsers(members, 'message:new', presentMessage(message));
}

async function store(userId, chatId) {
  const { chat, members, closed } = await chatAccess(userId, chatId);
  if (closed) throw AppError.conflict('This chat is closed', { code: 'CHAT_CLOSED' });
  return { chat, members };
}

// Sending the same clientMessageId twice stores ONE message (safe to retry after a network drop).
export async function sendMessage(userId, chatId, { body, clientMessageId }) {
  const { chat, members } = await store(userId, chatId);
  const existing = await ChatMessage.findOne({ chat: chatId, clientMessageId });
  if (existing) return { message: existing, duplicate: true };
  let message;
  try {
    message = await ChatMessage.create({
      chat: chatId,
      sender: userId,
      type: MESSAGE_TYPE.TEXT,
      body,
      clientMessageId,
    });
  } catch (err) {
    if (!duplicateKey(err)) throw err;
    return {
      message: await ChatMessage.findOne({ chat: chatId, clientMessageId }),
      duplicate: true,
    };
  }
  await afterMessage(chat, members, message, userId);
  return { message, duplicate: false };
}

export async function sendImage(userId, chatId, upload) {
  const { chat, members } = await store(userId, chatId);
  const file = await processUpload(upload, { folder: `chats/${chatId}`, allowed: IMAGE_MIMES });
  let message;
  try {
    message = await ChatMessage.create({
      chat: chatId,
      sender: userId,
      type: MESSAGE_TYPE.IMAGE,
      attachment: file,
      clientMessageId: crypto.randomUUID(),
    });
  } catch (err) {
    await removeStored(file);
    throw err;
  }
  await afterMessage(chat, members, message, userId);
  return message;
}

export async function markRead(userId, chatId) {
  const { chat, members, since } = await chatAccess(userId, chatId);
  await ChatMessage.updateMany(
    {
      chat: chatId,
      createdAt: mongoose.trusted({ $gte: since }),
      sender: mongoose.trusted({ $ne: userId }),
      'readBy.user': mongoose.trusted({ $ne: userId }),
    },
    { $push: { readBy: { user: userId, at: new Date() } } },
  );
  await Chat.updateOne({ _id: chat._id }, { $set: { [`unreadCounts.${userId}`]: 0 } });
  const others = members.filter((id) => id !== String(userId));
  emitToUsers(others, 'chat:read', {
    chatId: String(chat._id),
    userId: String(userId),
    at: new Date(),
  });
}

export async function typing(userId, chatId) {
  const { chat, members, closed } = await chatAccess(userId, chatId);
  if (closed) return;
  const others = members.filter((id) => id !== String(userId));
  emitToUsers(others, 'chat:typing', { chatId: String(chat._id), userId: String(userId) });
}

// ---- admin (complaint investigation) ---------------------------------------------------------------

export async function adminListMessages(chatId, { before, limit }) {
  const chat = await Chat.findById(chatId);
  if (!chat) throw AppError.notFound('Chat not found');
  const rows = await ChatMessage.find({
    chat: chatId,
    deletedAt: mongoose.trusted({ $exists: false }),
    ...(before ? { _id: mongoose.trusted({ $lt: before }) } : {}),
  })
    .sort({ _id: -1 })
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  return {
    chat,
    items,
    nextCursor: rows.length > limit ? String(items[items.length - 1]._id) : null,
  };
}
