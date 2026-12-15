import mongoose from 'mongoose';
import { User } from '../../models/index.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentChat, presentMessage } from './chats.presenter.js';
import * as service from './chats.service.js';

async function chatData(chat, userId) {
  const users = await User.find({ _id: mongoose.trusted({ $in: chat.participants }) })
    .select('fullName')
    .lean();
  const names = new Map(users.map((u) => [String(u._id), u.fullName]));
  return presentChat(chat, { userId, names });
}

export async function openBooking(req, res) {
  const chat = await service.ensureBookingChat(req.user.id, req.valid.params.bookingId);
  return sendSuccess(res, { data: { chat: await chatData(chat, req.user.id) } });
}

export async function openProject(req, res) {
  const chat = await service.ensureProjectChat(req.user.id, req.valid.params.projectId);
  return sendSuccess(res, { data: { chat: await chatData(chat, req.user.id) } });
}

export async function list(req, res) {
  const { items, names, meta } = await service.listChats(req.user.id, req.valid.query);
  return sendSuccess(res, {
    data: { chats: items.map((c) => presentChat(c, { userId: req.user.id, names })) },
    meta,
  });
}

export async function messages(req, res) {
  const { items, nextCursor } = await service.listMessages(
    req.user.id,
    req.valid.params.id,
    req.valid.query,
  );
  return sendSuccess(res, {
    data: { messages: items.map(presentMessage).reverse(), nextCursor },
  });
}

export async function send(req, res) {
  const { message, duplicate } = await service.sendMessage(
    req.user.id,
    req.valid.params.id,
    req.valid.body,
  );
  return sendSuccess(res, {
    statusCode: duplicate ? 200 : 201,
    message: duplicate ? 'Message already sent' : 'Message sent',
    data: { message: presentMessage(message) },
  });
}

export async function sendImage(req, res) {
  const message = await service.sendImage(req.user.id, req.valid.params.id, req.file);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Photo sent',
    data: { message: presentMessage(message) },
  });
}

export async function read(req, res) {
  await service.markRead(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Marked as read' });
}

export async function adminMessages(req, res) {
  const { chat, items, nextCursor } = await service.adminListMessages(
    req.valid.params.id,
    req.valid.query,
  );
  // Reading private conversations is always audited.
  await recordAudit(req, {
    action: 'chat.admin.read',
    entity: { kind: 'Chat', id: chat._id },
    changes: { count: items.length },
  });
  return sendSuccess(res, {
    data: { messages: items.map(presentMessage).reverse(), nextCursor },
  });
}
