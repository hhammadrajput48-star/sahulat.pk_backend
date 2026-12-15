import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { Notification } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { emitToUser } from '../../sockets/realtime.js';
import { presentNotification } from './notifications.presenter.js';

// In-app notification record, pushed live to the user's open sockets. Every producer in the app goes
// through this one function. A realtime failure never breaks the action that caused the notification.
export async function createNotification({
  userId,
  type,
  title,
  body,
  entity,
  priority = 'normal',
}) {
  const doc = await Notification.create({
    user: userId,
    type,
    title,
    body,
    priority,
    ...(entity ? { entity: { kind: entity.kind, id: entity.id } } : {}),
  });
  try {
    emitToUser(userId, 'notification:new', presentNotification(doc));
  } catch (err) {
    logger.warn({ err }, 'Realtime notification push failed');
  }
  return doc;
}

export async function listNotifications(userId, { page, limit, unread }) {
  const filter = {
    user: userId,
    ...(unread ? { readAt: mongoose.trusted({ $exists: false }) } : {}),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Notification.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export const unreadCount = (userId) =>
  Notification.countDocuments({ user: userId, readAt: mongoose.trusted({ $exists: false }) });

export async function markRead(userId, id) {
  const doc = await Notification.findOneAndUpdate(
    { _id: id, user: userId },
    { $set: { readAt: new Date() } },
    { new: true },
  );
  if (!doc) throw AppError.notFound('Notification not found');
  return doc;
}

export async function markAllRead(userId) {
  const result = await Notification.updateMany(
    { user: userId, readAt: mongoose.trusted({ $exists: false }) },
    { $set: { readAt: new Date() } },
  );
  return result.modifiedCount;
}
