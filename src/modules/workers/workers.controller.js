import { sendSuccess } from '../../utils/response.js';
import * as service from './workers.service.js';

export async function getMine(req, res) {
  return sendSuccess(res, { data: { profile: await service.getOwnProfile(req.user.id) } });
}

export async function updateMine(req, res) {
  const profile = await service.updateOwnProfile(req.user.id, req.valid.body);
  return sendSuccess(res, { message: 'Profile updated', data: { profile } });
}

export async function updateLocation(req, res) {
  const profile = await service.setLocation(req.user.id, req.valid.body);
  return sendSuccess(res, { message: 'Location updated', data: { profile } });
}

export async function updateAvailability(req, res) {
  const profile = await service.setAvailability(req.user.id, req.valid.body.availability);
  return sendSuccess(res, { message: 'Availability updated', data: { profile } });
}

export async function getPublic(req, res) {
  return sendSuccess(res, {
    data: { worker: await service.getPublicProfile(req.valid.params.id) },
  });
}

export async function search(req, res) {
  const { items, meta } = await service.searchWorkers(req.valid.query);
  return sendSuccess(res, { data: { workers: items }, meta });
}
