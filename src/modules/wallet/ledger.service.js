import mongoose from 'mongoose';
import {
  LEDGER_BUCKET as BUCKET,
  LEDGER_DIRECTION as DIR,
  WALLET_STATUS,
  WALLET_TX_TYPE as TX,
} from '../../config/enums.js';
import { Wallet, WalletTransaction } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';

// The only place that changes wallet balances. Rules:
//  - every change is an append-only WalletTransaction, written in the same MongoDB transaction as the
//    balance change (a session is mandatory);
//  - balances move with a conditional $inc, so a debit can never take a balance below zero, even when
//    two requests race;
//  - every entry has an idempotencyKey; repeating a call returns the original entry and changes nothing;
//  - mistakes are corrected with postReversal(), which inserts an opposite entry (an entry can be
//    reversed once only).

function requireSession(session) {
  if (!session) throw new Error('Ledger changes must run inside a MongoDB transaction');
}

export async function getOrCreateWallet(userId, { session } = {}) {
  return Wallet.findOneAndUpdate(
    { user: userId },
    { $setOnInsert: { user: userId } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session },
  );
}

const insufficient = () =>
  AppError.conflict('Insufficient wallet balance', { code: 'INSUFFICIENT_BALANCE' });

// Counters kept next to the balance: lifetime earnings and withdrawals.
function counterChange({ type, direction, reversedType, amountPaisa }) {
  const sign = direction === DIR.CREDIT ? 1 : -1;
  if (type === TX.EARNING) return { totalEarnedPaisa: amountPaisa };
  if (type === TX.PAYOUT) return { totalWithdrawnPaisa: amountPaisa };
  if (type === TX.REVERSAL && reversedType === TX.EARNING)
    return { totalEarnedPaisa: sign * amountPaisa };
  if (type === TX.REVERSAL && reversedType === TX.PAYOUT)
    return { totalWithdrawnPaisa: sign * amountPaisa };
  return {};
}

export async function postEntry({
  userId,
  type,
  direction,
  bucket = BUCKET.AVAILABLE,
  amountPaisa,
  reference,
  idempotencyKey,
  description,
  createdBy,
  reversalOf,
  reversedType,
  allowFrozen = false,
  session,
}) {
  requireSession(session);
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 1) {
    throw new Error('Ledger amount must be a positive whole number of paisa');
  }
  const wallet = await getOrCreateWallet(userId, { session });

  const existing = await WalletTransaction.findOne({
    wallet: wallet._id,
    idempotencyKey,
  }).session(session);
  if (existing) return { entry: existing, replayed: true };

  if (wallet.status === WALLET_STATUS.FROZEN && direction === DIR.DEBIT && !allowFrozen) {
    throw AppError.forbidden('This wallet is frozen', { code: 'WALLET_FROZEN' });
  }

  const field = bucket === BUCKET.PENDING ? 'pendingPaisa' : 'balancePaisa';
  const sign = direction === DIR.CREDIT ? 1 : -1;
  const inc = { [field]: sign * amountPaisa };
  for (const [key, value] of Object.entries(
    counterChange({ type, direction, reversedType, amountPaisa }),
  )) {
    inc[key] = value;
  }
  const filter = { _id: wallet._id };
  if (direction === DIR.DEBIT) filter[field] = mongoose.trusted({ $gte: amountPaisa });
  for (const [key, value] of Object.entries(inc)) {
    if (key.startsWith('total') && value < 0) filter[key] = mongoose.trusted({ $gte: -value });
  }

  const updated = await Wallet.findOneAndUpdate(
    filter,
    { $inc: inc },
    { returnDocument: 'after', session },
  );
  if (!updated) throw insufficient();

  const [entry] = await WalletTransaction.create(
    [
      {
        wallet: wallet._id,
        user: userId,
        type,
        direction,
        bucket,
        amountPaisa,
        balanceAfterPaisa: updated[field],
        reference,
        reversalOf,
        idempotencyKey,
        description,
        createdBy,
      },
    ],
    { session },
  );
  return { entry, replayed: false };
}

// Undo one earlier entry by inserting the opposite entry. Fails if it was already reversed.
export async function postReversal({
  originalId,
  idempotencyKey,
  description,
  createdBy,
  allowFrozen = true,
  session,
}) {
  requireSession(session);
  const original = await WalletTransaction.findById(originalId).session(session);
  if (!original) throw AppError.notFound('Ledger entry not found');
  if (original.type === TX.REVERSAL) {
    throw AppError.conflict('A reversal cannot itself be reversed', { code: 'ALREADY_REVERSAL' });
  }
  return postEntry({
    userId: original.user,
    type: TX.REVERSAL,
    direction: original.direction === DIR.CREDIT ? DIR.DEBIT : DIR.CREDIT,
    bucket: original.bucket,
    amountPaisa: original.amountPaisa,
    reference: original.reference,
    reversalOf: original._id,
    reversedType: original.type,
    idempotencyKey,
    description,
    createdBy,
    allowFrozen,
    session,
  });
}
