import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import {
  BOOKING_PAYMENT_STATUS as BPS,
  COMMISSION_STATUS,
  LEDGER_DIRECTION as DIR,
  LEDGER_REFERENCE_KIND as REF,
  MILESTONE_STATUS,
  PAYMENT_ORDER_STATUS as OS,
  PAYMENT_TX_STATUS,
  PAYMENT_TX_TYPE,
  REFUND_STATUS as RS,
  WALLET_TX_TYPE as TX,
} from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { getGateway } from '../../integrations/payments/index.js';
import {
  Booking,
  Commission,
  PaymentOrder,
  ProjectMilestone,
  PaymentTransaction,
  Refund,
  Wallet,
} from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';
import { postEntry } from '../wallet/ledger.service.js';

const OPEN = [RS.REQUESTED, RS.APPROVED, RS.PROCESSING];
const REFUNDABLE_ORDER = [OS.PAID, OS.PARTIALLY_REFUNDED];

// The worker's share of a refund, rounded down so the worker never gives back more than their earning
// across several partial refunds. Example: refund Rs. 1,000 of a Rs. 5,000 job (worker earned Rs. 4,500)
// => worker gives back Rs. 900.
export function workerShareOfRefund(refundPaisa, workerEarningPaisa, grossPaisa) {
  return Math.floor((refundPaisa * workerEarningPaisa) / grossPaisa);
}

async function notify(userId, title, body, refundId) {
  try {
    await createNotification({
      userId,
      type: 'refund',
      title,
      body,
      entity: { kind: 'refund', id: refundId },
    });
  } catch (err) {
    logger.warn({ err }, 'Refund notification failed');
  }
}

// ---- customer ------------------------------------------------------------------------------------

export async function requestRefund(
  customerId,
  { orderId, amountPaisa, reason, details },
  idempotencyKey,
) {
  const replay = await Refund.findOne({ requestedBy: customerId, idempotencyKey });
  if (replay) return { refund: replay, replayed: true };

  const order = await PaymentOrder.findOne({ _id: orderId, customer: customerId });
  if (!order) throw AppError.notFound('Payment not found');
  if (!REFUNDABLE_ORDER.includes(order.status)) {
    throw AppError.conflict('This payment cannot be refunded', { code: 'ORDER_NOT_REFUNDABLE' });
  }
  if (await Refund.exists({ paymentOrder: order._id, status: mongoose.trusted({ $in: OPEN }) })) {
    throw AppError.conflict('A refund for this payment is already being processed', {
      code: 'REFUND_IN_PROGRESS',
    });
  }
  const remaining = order.amountPaisa - order.refundedPaisa;
  const amount = amountPaisa ?? remaining;
  if (amount < 1 || amount > remaining) {
    throw AppError.unprocessable('Refund amount is more than what can still be refunded', [
      { field: 'body.amountPaisa', message: `At most ${remaining} paisa can be refunded` },
    ]);
  }
  const refund = await Refund.create({
    paymentOrder: order._id,
    booking: order.booking,
    customer: customerId,
    requestedBy: customerId,
    amountPaisa: amount,
    reason,
    details,
    idempotencyKey,
  });
  return { refund, replayed: false };
}

export const listMyRefunds = (customerId, q) =>
  paged({ customer: customerId, ...(q.status ? { status: q.status } : {}) }, q);

// ---- admin ---------------------------------------------------------------------------------------

export const adminListRefunds = (q) => paged(q.status ? { status: q.status } : {}, q);

export async function adminGetRefund(id) {
  const refund = await Refund.findById(id);
  if (!refund) throw AppError.notFound('Refund not found');
  return refund;
}

export async function rejectRefund(adminId, id, note) {
  const refund = await Refund.findOneAndUpdate(
    { _id: id, status: RS.REQUESTED },
    {
      $set: { status: RS.REJECTED, decidedBy: adminId, decidedAt: new Date(), decisionNote: note },
    },
    { returnDocument: 'after' },
  );
  if (!refund) return missingOrInvalid(id);
  await notify(refund.customer, 'Refund request declined', note, refund._id);
  return refund;
}

// Approve = pay the customer back through the gateway, then update every record in ONE transaction:
// order, booking, payment log, commission and (when the worker was already paid) the worker's wallet.
// platformAbsorbs=true means the platform pays the worker's share itself instead of taking it back from
// the worker (use it when the worker has already withdrawn the money).
export async function approveRefund(adminId, id, { note, platformAbsorbs, providerRefundId }) {
  // Gateways without a refund API (JazzCash): the money is returned by hand in the provider's portal first.
  const manual = getGateway().capabilities.refunds === false;
  if (manual && !providerRefundId) {
    throw AppError.badRequest(
      "This payment provider has no refund API. Refund the customer in the provider's merchant portal, then approve with its reference as providerRefundId.",
      { code: 'MANUAL_REFUND_REQUIRED' },
    );
  }
  const refund = await Refund.findOneAndUpdate(
    { _id: id, status: mongoose.trusted({ $in: [RS.REQUESTED, RS.FAILED, RS.PROCESSING] }) },
    {
      $set: {
        status: RS.PROCESSING,
        decidedBy: adminId,
        decidedAt: new Date(),
        decisionNote: note,
      },
    },
    { returnDocument: 'after' },
  );
  if (!refund) return missingOrInvalid(id);

  const order = await PaymentOrder.findById(refund.paymentOrder);
  if (
    !order ||
    !REFUNDABLE_ORDER.includes(order.status) ||
    refund.amountPaisa > order.amountPaisa - order.refundedPaisa
  ) {
    await Refund.updateOne({ _id: id }, { $set: { status: RS.FAILED } });
    throw AppError.conflict('The payment can no longer cover this refund', {
      code: 'ORDER_NOT_REFUNDABLE',
    });
  }

  // Check BEFORE sending money out that the worker's wallet can cover its share.
  const commission = await findSettlement(order);
  const share =
    commission && !platformAbsorbs
      ? workerShareOfRefund(
          refund.amountPaisa,
          commission.workerEarningPaisa,
          commission.grossAmountPaisa,
        )
      : 0;
  if (share > 0) {
    const wallet = await Wallet.findOne({ user: commission.worker });
    if (!wallet || wallet.balancePaisa < share) {
      await Refund.updateOne({ _id: id }, { $set: { status: RS.REQUESTED } });
      throw AppError.conflict(
        "The worker's wallet cannot cover their share. Approve again with platformAbsorbs=true to refund from platform funds.",
        { code: 'WORKER_BALANCE_INSUFFICIENT' },
      );
    }
  }

  let gatewayResult;
  try {
    gatewayResult = manual
      ? { providerRefundId: `manual_${providerRefundId}` }
      : await getGateway().refund({
          providerOrderId: order.providerOrderId,
          amountPaisa: refund.amountPaisa,
          idempotencyKey: `refund-${refund._id}`,
        });
  } catch (err) {
    logger.error({ err, refundId: String(refund._id) }, 'Gateway refund failed');
    await Refund.updateOne({ _id: id }, { $set: { status: RS.FAILED } });
    throw new AppError(
      'The payment provider could not process the refund. You can try again.',
      502,
      { code: 'GATEWAY_ERROR' },
    );
  }

  const completed = await withTransaction((session) =>
    completeRefund(refund, order, commission, share, gatewayResult.providerRefundId, session),
  );
  await notify(
    completed.customer,
    'Refund completed',
    'Your refund has been processed.',
    completed._id,
  );
  return completed;
}

// Has the worker already been paid for what this order covers? Returns who, and the split, or null.
// Booking payments are recorded in Commission; milestone payments keep their own snapshot.
async function findSettlement(order) {
  if (order.milestone) {
    const m = await ProjectMilestone.findById(order.milestone);
    if (m?.status !== MILESTONE_STATUS.PAID || !m.payee) return null;
    return {
      worker: m.payee,
      workerEarningPaisa: m.workerEarningPaisa,
      grossAmountPaisa: m.amountPaisa,
    };
  }
  const record = await Commission.findOne({
    booking: order.booking,
    status: COMMISSION_STATUS.SETTLED,
  });
  return record
    ? {
        worker: record.worker,
        workerEarningPaisa: record.workerEarningPaisa,
        grossAmountPaisa: record.grossAmountPaisa,
        record,
      }
    : null;
}

async function completeRefund(refund, order, commission, share, providerRefundId, session) {
  const totalRefunded = order.refundedPaisa + refund.amountPaisa;
  const full = totalRefunded === order.amountPaisa;

  const updatedOrder = await PaymentOrder.findOneAndUpdate(
    { _id: order._id, refundedPaisa: order.refundedPaisa },
    { $set: { refundedPaisa: totalRefunded, status: full ? OS.REFUNDED : OS.PARTIALLY_REFUNDED } },
    { returnDocument: 'after', session },
  );
  if (!updatedOrder)
    throw AppError.conflict('The payment changed while refunding. Please try again.', {
      code: 'CONCURRENT_UPDATE',
    });

  if (order.booking) {
    await Booking.updateOne(
      { _id: order.booking },
      { $set: { paymentStatus: full ? BPS.REFUNDED : BPS.PARTIALLY_REFUNDED } },
      { session },
    );
  }
  await PaymentTransaction.create(
    [
      {
        paymentOrder: order._id,
        provider: order.provider,
        eventId: `refund:${refund._id}`,
        type: PAYMENT_TX_TYPE.REFUND,
        status: PAYMENT_TX_STATUS.SUCCEEDED,
        amountPaisa: refund.amountPaisa,
        signatureVerified: true, // confirmed by the gateway's own API response, not by a client
        payloadHash: createHash('sha256').update(providerRefundId).digest('hex'),
      },
    ],
    { session },
  );

  let walletReversal;
  if (share > 0) {
    const { entry } = await postEntry({
      userId: commission.worker,
      type: TX.REFUND,
      direction: DIR.DEBIT,
      amountPaisa: share,
      reference: { kind: REF.REFUND, id: refund._id },
      idempotencyKey: `refund-clawback:${refund._id}`,
      description: 'Share of a customer refund',
      createdBy: refund.decidedBy,
      allowFrozen: true,
      session,
    });
    walletReversal = entry._id;
  }
  if (commission?.record && full) {
    await Commission.updateOne(
      { _id: commission.record._id },
      { $set: { status: COMMISSION_STATUS.REVERSED } },
      { session },
    );
  }
  return Refund.findByIdAndUpdate(
    refund._id,
    {
      $set: {
        status: RS.COMPLETED,
        providerRefundId,
        completedAt: new Date(),
        ...(walletReversal ? { walletReversal } : {}),
      },
    },
    { returnDocument: 'after', session },
  );
}

async function missingOrInvalid(id) {
  if (!(await Refund.exists({ _id: id }))) throw AppError.notFound('Refund not found');
  throw AppError.conflict('This refund is not in a state that allows this action', {
    code: 'INVALID_STATE',
  });
}

async function paged(filter, { page, limit }) {
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Refund.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Refund.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}
