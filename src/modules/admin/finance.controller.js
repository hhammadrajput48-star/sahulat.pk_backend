import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { presentEntry, presentWallet } from '../wallet/wallet.presenter.js';
import { idempotencyKeySchema } from '../payments/payments.validators.js';
import { presentOrder } from '../payments/payments.presenter.js';
import { recordAudit } from './audit.service.js';
import * as service from './finance.service.js';

export async function summary(req, res) {
  return sendSuccess(res, { data: { summary: await service.summary(req.valid.query) } });
}

export async function payments(req, res) {
  const { items, meta } = await service.listPayments(req.valid.query);
  return sendSuccess(res, { data: { orders: items.map((o) => presentOrder(o)) }, meta });
}

export async function wallet(req, res) {
  const { wallet: w, recent } = await service.getWalletWithHistory(req.valid.params.userId);
  return sendSuccess(res, { data: { wallet: presentWallet(w), recent: recent.map(presentEntry) } });
}

async function freeze(req, res, frozen) {
  const { userId } = req.valid.params;
  const w = await service.setFrozen(req.user.id, userId, frozen, req.valid.body?.reason);
  await recordAudit(req, {
    action: frozen ? 'wallet.freeze' : 'wallet.unfreeze',
    entity: { kind: 'Wallet', id: w._id },
    changes: { reason: req.valid.body?.reason },
  });
  return sendSuccess(res, {
    message: frozen ? 'Wallet frozen' : 'Wallet unfrozen',
    data: { wallet: presentWallet(w) },
  });
}
export const freezeWallet = (req, res) => freeze(req, res, true);
export const unfreezeWallet = (req, res) => freeze(req, res, false);

export async function adjust(req, res) {
  const parsed = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
  if (!parsed.success) {
    throw AppError.badRequest('A valid Idempotency-Key header is required', {
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }
  const { entry, replayed } = await service.adjust(
    req.user.id,
    req.valid.params.userId,
    req.valid.body,
    parsed.data,
  );
  if (!replayed) {
    await recordAudit(req, {
      action: 'wallet.adjust',
      entity: { kind: 'WalletTransaction', id: entry._id },
      changes: { ...req.valid.body, forUser: req.valid.params.userId },
    });
  }
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: 'Adjustment recorded',
    data: { entry: presentEntry(entry) },
  });
}
