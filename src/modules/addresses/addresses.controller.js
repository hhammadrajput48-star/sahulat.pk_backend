import { sendSuccess } from '../../utils/response.js';
import * as service from './addresses.service.js';

export async function create(req, res) {
  const address = await service.createAddress(req.user.id, req.valid.body);
  return sendSuccess(res, { statusCode: 201, message: 'Address saved', data: { address } });
}

export async function list(req, res) {
  const { items, meta } = await service.listAddresses(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { addresses: items }, meta });
}

export async function get(req, res) {
  return sendSuccess(res, {
    data: { address: await service.getAddress(req.user.id, req.valid.params.id) },
  });
}

export async function update(req, res) {
  const address = await service.updateAddress(req.user.id, req.valid.params.id, req.valid.body);
  return sendSuccess(res, { message: 'Address updated', data: { address } });
}

export async function setDefault(req, res) {
  const address = await service.makeDefault(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Default address updated', data: { address } });
}

export async function remove(req, res) {
  await service.deleteAddress(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Address deleted' });
}
