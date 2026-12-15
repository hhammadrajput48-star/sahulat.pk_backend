import mongoose from 'mongoose';
import {
  COMMISSION_STATUS,
  LEDGER_DIRECTION as DIR,
  LEDGER_REFERENCE_KIND as REF,
  PAYMENT_ORDER_STATUS as OS,
  PAYOUT_STATUS as PS,
  WALLET_STATUS,
  WALLET_TX_TYPE as TX,
} from '../../config/enums.js';
import {
  Commission,
  PaymentOrder,
  Payout,
  ProjectMilestone,
  Refund,
  Wallet,
  WalletTransaction,
} from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { getOrCreateWallet, postEntry } from '../wallet/ledger.service.js';

const sum = (field) => ({ $sum: field });
const total = (rows, key = 'total') => rows[0]?.[key] ?? 0;
const dateRange = (field, { from, to }) =>
  from || to ? { [field]: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) } } : {};

// Platform-wide money summary, all in paisa. "liabilities" is what the platform owes workers right now.
export async function summary({ from, to }) {
  const [
    paidIn,
    refunded,
    commission,
    milestones,
    payoutsPaid,
    payoutsOpen,
    liabilities,
    refundsOpen,
  ] = await Promise.all([
    PaymentOrder.aggregate([
      {
        $match: {
          status: { $in: [OS.PAID, OS.PARTIALLY_REFUNDED, OS.REFUNDED] },
          ...dateRange('paidAt', { from, to }),
        },
      },
      { $group: { _id: null, total: sum('$amountPaisa'), count: sum(1) } },
    ]),
    Refund.aggregate([
      { $match: { status: 'completed', ...dateRange('completedAt', { from, to }) } },
      { $group: { _id: null, total: sum('$amountPaisa'), count: sum(1) } },
    ]),
    Commission.aggregate([
      { $match: { status: COMMISSION_STATUS.SETTLED, ...dateRange('settledAt', { from, to }) } },
      {
        $group: {
          _id: null,
          total: sum('$commissionAmountPaisa'),
          workerEarnings: sum('$workerEarningPaisa'),
          count: sum(1),
        },
      },
    ]),
    ProjectMilestone.aggregate([
      { $match: { status: 'paid', ...dateRange('paidAt', { from, to }) } },
      {
        $group: {
          _id: null,
          total: sum('$commissionAmountPaisa'),
          workerEarnings: sum('$workerEarningPaisa'),
          count: sum(1),
        },
      },
    ]),
    Payout.aggregate([
      { $match: { status: PS.PAID, ...dateRange('paidAt', { from, to }) } },
      { $group: { _id: null, total: sum('$amountPaisa'), count: sum(1) } },
    ]),
    Payout.aggregate([
      { $match: { status: { $in: [PS.REQUESTED, PS.APPROVED, PS.PROCESSING] } } },
      { $group: { _id: null, total: sum('$amountPaisa'), count: sum(1) } },
    ]),
    Wallet.aggregate([
      { $group: { _id: null, available: sum('$balancePaisa'), held: sum('$pendingPaisa') } },
    ]),
    Refund.countDocuments({
      status: mongoose.trusted({ $in: ['requested', 'processing', 'failed'] }),
    }),
  ]);
  return {
    period: { from: from ?? null, to: to ?? null },
    paymentsReceivedPaisa: total(paidIn),
    paymentsCount: total(paidIn, 'count'),
    refundedPaisa: total(refunded),
    commissionEarnedPaisa: total(commission) + total(milestones),
    workerEarningsPaisa: total(commission, 'workerEarnings') + total(milestones, 'workerEarnings'),
    payoutsPaidPaisa: total(payoutsPaid),
    payoutsOpenPaisa: total(payoutsOpen),
    payoutsOpenCount: total(payoutsOpen, 'count'),
    walletLiabilityPaisa: {
      available: total(liabilities, 'available'),
      held: total(liabilities, 'held'),
    },
    refundsNeedingActionCount: refundsOpen,
  };
}

export async function listPayments({ page, limit, status }) {
  const filter = status ? { status } : {};
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    PaymentOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    PaymentOrder.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getWalletWithHistory(userId) {
  const wallet = await Wallet.findOne({ user: userId });
  if (!wallet) throw AppError.notFound('Wallet not found');
  const recent = await WalletTransaction.find({ wallet: wallet._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(50);
  return { wallet, recent };
}

export async function setFrozen(adminId, userId, frozen, reason) {
  const wallet = await Wallet.findOneAndUpdate(
    { user: userId },
    frozen
      ? { $set: { status: WALLET_STATUS.FROZEN, frozenReason: reason, frozenBy: adminId } }
      : { $set: { status: WALLET_STATUS.ACTIVE }, $unset: { frozenReason: 1, frozenBy: 1 } },
    { returnDocument: 'after' },
  );
  if (!wallet) throw AppError.notFound('Wallet not found');
  return wallet;
}

// Manual correction by an admin. It is an ordinary ledger entry (never an edit): who, why and how much
// are recorded, and the balance still cannot go below zero.
export async function adjust(adminId, userId, { direction, amountPaisa, reason }, idempotencyKey) {
  return withTransaction(async (session) => {
    await getOrCreateWallet(userId, { session });
    return postEntry({
      userId,
      type: TX.ADJUSTMENT,
      direction: direction === 'credit' ? DIR.CREDIT : DIR.DEBIT,
      amountPaisa,
      reference: { kind: REF.ADJUSTMENT, id: new mongoose.Types.ObjectId() },
      idempotencyKey: `adjust:${adminId}:${idempotencyKey}`,
      description: reason,
      createdBy: adminId,
      allowFrozen: true,
      session,
    });
  });
}
