import { sendSuccess } from '../../utils/response.js';
import { presentEntry, presentWallet } from './wallet.presenter.js';
import * as service from './wallet.service.js';

export async function getWallet(req, res) {
  const wallet = await service.getMyWallet(req.user.id);
  return sendSuccess(res, { data: { wallet: presentWallet(wallet) } });
}

export async function listTransactions(req, res) {
  const { items, meta } = await service.listMyTransactions(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { transactions: items.map(presentEntry) }, meta });
}
