import { sendSuccess } from '../../utils/response.js';
import { presentNotification } from './notifications.presenter.js';
import * as service from './notifications.service.js';

export async function list(req, res) {
  const { items, meta } = await service.listNotifications(req.user.id, req.valid.query);
  return sendSuccess(res, {
    data: { notifications: items.map(presentNotification) },
    meta,
  });
}

export async function count(req, res) {
  return sendSuccess(res, { data: { unread: await service.unreadCount(req.user.id) } });
}

export async function read(req, res) {
  const doc = await service.markRead(req.user.id, req.valid.params.id);
  return sendSuccess(res, { data: { notification: presentNotification(doc) } });
}

export async function readAll(req, res) {
  const updated = await service.markAllRead(req.user.id);
  return sendSuccess(res, { message: 'All notifications marked as read', data: { updated } });
}
