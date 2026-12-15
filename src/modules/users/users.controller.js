import { sendSuccess } from '../../utils/response.js';
import * as service from './users.service.js';

export async function getMe(req, res) {
  return sendSuccess(res, { data: { user: await service.getProfile(req.user.id) } });
}

export async function updateMe(req, res) {
  const user = await service.updateProfile(req.user.id, req.valid.body);
  return sendSuccess(res, { message: 'Profile updated', data: { user } });
}
