import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import {
  LEDGER_BUCKET as BUCKET,
  LEDGER_DIRECTION as DIR,
  LEDGER_REFERENCE_KIND as REF,
  PAYOUT_STATUS as PS,
  WALLET_TX_TYPE as TX,
} from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { Payout, WalletTransaction } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { decryptText, encryptText } from '../../utils/crypto.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';
import { getOrCreateWallet, postEntry, postReversal } from '../wallet/ledger.service.js';

const OPEN = [PS.REQUESTED, PS.APPROVED, PS.PROCESSING];
const MAX_OPEN_PAYOUTS = 3;
const keys = (id) => ({
  hold: `payout-hold:${id}:avail`,
  pend: `payout-hold:${id}:pend`,
  releaseAvail: `payout-release:${id}:avail`,
  releasePend: `payout-release:${id}:pend`,
  paid: `payout-paid:${id}`,
});
const invalidState = () =>
  AppError.conflict('This payout is not in a state that allows this action', {
    code: 'INVALID_STATE',
  });

async function notify(userId, title, body, payoutId) {
  try {
    await createNotification({
      userId,
      type: 'payout',
      title,
      body,
      entity: { kind: 'payout', id: payoutId },
    });
  } catch (err) {
    logger.warn({ err }, 'Payout notification failed');
  }
}

// ---- worker --------------------------------------------------------------------------------------

// Moves the money out of the available balance into "pending" (a hold) in one transaction, so the same
// money cannot be withdrawn twice or spent while an admin reviews the request.
export async function requestPayout(workerId, { amountPaisa, destination }, idempotencyKey) {
  const replay = await Payout.findOne({ worker: workerId, idempotencyKey });
  if (replay) return { payout: replay, replayed: true };
  if (amountPaisa < env.PAYOUT_MIN_PAISA) {
    throw AppError.unprocessable('Amount is below the minimum payout', [
      { field: 'body.amountPaisa', message: `Minimum payout is ${env.PAYOUT_MIN_PAISA} paisa` },
    ]);
  }
  if (
    (await Payout.countDocuments({ worker: workerId, status: mongoose.trusted({ $in: OPEN }) })) >=
    MAX_OPEN_PAYOUTS
  ) {
    throw AppError.conflict('You already have several payout requests in progress', {
      code: 'TOO_MANY_OPEN_PAYOUTS',
    });
  }
  const { accountNumber, ...visible } = destination;
  const encrypted = encryptText(accountNumber); // fails early when the server has no key

  const payout = await withTransaction(async (session) => {
    const wallet = await getOrCreateWallet(workerId, { session });
    const id = new mongoose.Types.ObjectId();
    const k = keys(id);
    const reference = { kind: REF.PAYOUT, id };
    const { entry } = await postEntry({
      userId: workerId,
      type: TX.PAYOUT_HOLD,
      direction: DIR.DEBIT,
      amountPaisa,
      reference,
      idempotencyKey: k.hold,
      description: 'Held for payout request',
      session,
    });
    await postEntry({
      userId: workerId,
      type: TX.PAYOUT_HOLD,
      direction: DIR.CREDIT,
      bucket: BUCKET.PENDING,
      amountPaisa,
      reference,
      idempotencyKey: k.pend,
      description: 'Held for payout request',
      session,
    });
    const [created] = await Payout.create(
      [
        {
          _id: id,
          worker: workerId,
          wallet: wallet._id,
          amountPaisa,
          idempotencyKey,
          destination: {
            ...visible,
            accountLast4: accountNumber.replace(/\D/g, '').slice(-4),
            accountNumberEncrypted: encrypted,
          },
          holdTransaction: entry._id,
        },
      ],
      { session },
    );
    return created;
  });
  return { payout, replayed: false };
}

export async function listMyPayouts(workerId, { page, limit, status }) {
  return paged({ worker: workerId, ...(status ? { status } : {}) }, { page, limit });
}

export async function cancelPayout(workerId, id) {
  return withTransaction(async (session) => {
    const payout = await Payout.findOneAndUpdate(
      { _id: id, worker: workerId, status: PS.REQUESTED },
      { $set: { status: PS.CANCELLED } },
      { returnDocument: 'after', session },
    );
    if (!payout) {
      if (!(await Payout.exists({ _id: id, worker: workerId })))
        throw AppError.notFound('Payout not found');
      throw invalidState();
    }
    await releaseHold(payout, session, workerId);
    return payout;
  });
}

// ---- admin ---------------------------------------------------------------------------------------

export async function adminListPayouts({ page, limit, status, worker }) {
  return paged({ ...(status ? { status } : {}), ...(worker ? { worker } : {}) }, { page, limit });
}

export async function adminGetPayout(id) {
  const payout = await Payout.findById(id);
  if (!payout) throw AppError.notFound('Payout not found');
  return payout;
}

// The only place the full account number is decrypted. The controller writes an audit entry for it.
export async function adminRevealDestination(id) {
  const payout = await Payout.findById(id).select('+destination.accountNumberEncrypted');
  if (!payout) throw AppError.notFound('Payout not found');
  return {
    ...payout.destination.toObject(),
    accountNumber: decryptText(payout.destination.accountNumberEncrypted),
  };
}

export async function approvePayout(adminId, id) {
  const payout = await Payout.findOneAndUpdate(
    { _id: id, status: PS.REQUESTED },
    { $set: { status: PS.APPROVED, reviewedBy: adminId, reviewedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!payout) return missingOrInvalid(id);
  await notify(
    payout.worker,
    'Payout approved',
    'Your payout request was approved and will be sent soon.',
    payout._id,
  );
  return payout;
}

export async function rejectPayout(adminId, id, reason) {
  return closeWithRelease(adminId, id, PS.REJECTED, reason, 'Payout rejected', [
    PS.REQUESTED,
    PS.APPROVED,
  ]);
}

// The money could not be sent (wrong account, bank error ...): funds go back to the worker's wallet.
export async function failPayout(adminId, id, reason) {
  return closeWithRelease(adminId, id, PS.FAILED, reason, 'Payout failed', [
    PS.APPROVED,
    PS.PROCESSING,
  ]);
}

export async function markPaid(adminId, id, providerReference) {
  const payout = await withTransaction(async (session) => {
    const updated = await Payout.findOneAndUpdate(
      { _id: id, status: mongoose.trusted({ $in: [PS.APPROVED, PS.PROCESSING] }) },
      { $set: { status: PS.PAID, paidAt: new Date(), providerReference } },
      { returnDocument: 'after', session },
    );
    if (!updated) return null;
    const { entry } = await postEntry({
      userId: updated.worker,
      type: TX.PAYOUT,
      direction: DIR.DEBIT,
      bucket: BUCKET.PENDING,
      amountPaisa: updated.amountPaisa,
      reference: { kind: REF.PAYOUT, id: updated._id },
      idempotencyKey: keys(updated._id).paid,
      description: 'Payout sent',
      createdBy: adminId,
      allowFrozen: true,
      session,
    });
    return Payout.findByIdAndUpdate(
      updated._id,
      { $set: { payoutTransaction: entry._id } },
      { returnDocument: 'after', session },
    );
  });
  if (!payout) return missingOrInvalid(id);
  await notify(
    payout.worker,
    'Payout sent',
    'Your payout has been sent to your account.',
    payout._id,
  );
  return payout;
}

// ---- helpers -------------------------------------------------------------------------------------

async function closeWithRelease(adminId, id, status, reason, title, from) {
  const payout = await withTransaction(async (session) => {
    const updated = await Payout.findOneAndUpdate(
      { _id: id, status: mongoose.trusted({ $in: from }) },
      { $set: { status, rejectionReason: reason, reviewedBy: adminId, reviewedAt: new Date() } },
      { returnDocument: 'after', session },
    );
    if (!updated) return null;
    await releaseHold(updated, session, adminId);
    return updated;
  });
  if (!payout) return missingOrInvalid(id);
  await notify(
    payout.worker,
    title,
    `${reason}. The held amount is back in your wallet.`,
    payout._id,
  );
  return payout;
}

// Undoes both hold entries with reversal entries (the ledger is never edited).
async function releaseHold(payout, session, by) {
  const k = keys(payout._id);
  const find = (idempotencyKey) =>
    WalletTransaction.findOne({ wallet: payout.wallet, idempotencyKey }).session(session);
  const [pend, avail] = await Promise.all([find(k.pend), find(k.hold)]);
  if (!pend || !avail) throw new Error(`Hold entries missing for payout ${payout._id}`);
  await postReversal({
    originalId: pend._id,
    idempotencyKey: k.releasePend,
    createdBy: by,
    session,
  });
  await postReversal({
    originalId: avail._id,
    idempotencyKey: k.releaseAvail,
    createdBy: by,
    session,
  });
}

async function missingOrInvalid(id) {
  if (!(await Payout.exists({ _id: id }))) throw AppError.notFound('Payout not found');
  throw invalidState();
}

async function paged(filter, { page, limit }) {
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Payout.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Payout.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}
