import { WalletTransaction } from '../../models/index.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { getOrCreateWallet } from './ledger.service.js';

export const getMyWallet = (userId) => getOrCreateWallet(userId);

export async function listMyTransactions(userId, { page, limit, type }) {
  const wallet = await getOrCreateWallet(userId);
  const filter = { wallet: wallet._id, ...(type ? { type } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    WalletTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    WalletTransaction.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}
