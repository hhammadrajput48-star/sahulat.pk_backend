import mongoose from 'mongoose';
import { Address } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { toPoint } from '../../utils/geo.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';

export const MAX_ADDRESSES = 10;

// Every query is scoped by the authenticated user's id, so another user's address simply "does not exist".
async function findOwned(userId, id) {
  const address = await Address.findOne({ _id: id, user: userId, deletedAt: null });
  if (!address) throw AppError.notFound('Address not found');
  return address;
}

async function setDefault(userId, id) {
  await Address.updateMany(
    { user: userId, isDefault: true, _id: mongoose.trusted({ $ne: id }) },
    { $set: { isDefault: false } },
  );
  await Address.updateOne({ _id: id, user: userId }, { $set: { isDefault: true } });
}

export async function createAddress(userId, data) {
  const count = await Address.countDocuments({ user: userId, deletedAt: null });
  if (count >= MAX_ADDRESSES) {
    throw AppError.conflict(`You can save up to ${MAX_ADDRESSES} addresses`, {
      code: 'ADDRESS_LIMIT',
    });
  }
  const { location, isDefault, ...rest } = data;
  const address = await Address.create({
    ...rest,
    user: userId,
    ...(location ? { location: toPoint(location) } : {}),
  });
  if (isDefault || count === 0) await setDefault(userId, address._id);
  return Address.findById(address._id);
}

export async function listAddresses(userId, { page, limit }) {
  const filter = { user: userId, deletedAt: null };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Address.find(filter).sort({ isDefault: -1, createdAt: -1 }).skip(skip).limit(limit),
    Address.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export const getAddress = (userId, id) => findOwned(userId, id);

export async function updateAddress(userId, id, data) {
  const address = await findOwned(userId, id);
  const { location, isDefault, ...rest } = data;
  Object.assign(address, rest);
  if (location) address.location = toPoint(location);
  await address.save();
  if (isDefault) await setDefault(userId, address._id);
  return Address.findById(address._id);
}

export async function makeDefault(userId, id) {
  const address = await findOwned(userId, id);
  await setDefault(userId, address._id);
  return Address.findById(address._id);
}

export async function deleteAddress(userId, id) {
  const address = await findOwned(userId, id);
  const wasDefault = address.isDefault;
  address.deletedAt = new Date();
  address.isDefault = false;
  await address.save();

  if (wasDefault) {
    const next = await Address.findOne({ user: userId, deletedAt: null }).sort({ createdAt: -1 });
    if (next) await setDefault(userId, next._id);
  }
}
