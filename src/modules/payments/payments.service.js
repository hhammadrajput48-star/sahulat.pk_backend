import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import {
  BOOKING_MODE,
  BOOKING_PAYMENT_STATUS as BPS,
  BOOKING_STATUS as BS,
  MILESTONE_STATUS,
  PROJECT_STATUS,
  PAYMENT_ORDER_STATUS as OS,
  PAYMENT_PURPOSE,
  PAYMENT_TX_STATUS,
  PAYMENT_TX_TYPE,
  REFUND_REASON,
  REFUND_STATUS,
} from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { getGateway } from '../../integrations/payments/index.js';
import {
  Booking,
  PaymentOrder,
  PaymentTransaction,
  Project,
  ProjectMilestone,
  Refund,
} from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';
import {
  notifyPayeePaid,
  notifyWorkerPaid,
  settleBooking,
  settleMilestone,
} from './settlement.service.js';

const MILESTONE_PAYABLE = [
  MILESTONE_STATUS.PENDING,
  MILESTONE_STATUS.IN_PROGRESS,
  MILESTONE_STATUS.SUBMITTED,
  MILESTONE_STATUS.APPROVED,
];
const PAYABLE = [BS.ASSIGNED, BS.IN_PROGRESS, BS.AWAITING_CONFIRMATION, BS.COMPLETED];
const OPEN_ORDER = [OS.CREATED, OS.PENDING];
const isDuplicateKey = (err) => err?.code === 11000;

// ---- customer: start a payment -------------------------------------------------------------------

// What is being paid for. The amount always comes from the server's own records (the booking's pricing or
// the milestone's agreed amount); the client never sends an amount.
async function resolveTarget(customerId, { bookingId, milestoneId }) {
  if (milestoneId) {
    const milestone = await ProjectMilestone.findById(milestoneId);
    const project =
      milestone && (await Project.findOne({ _id: milestone.project, customer: customerId }));
    if (!project) throw AppError.notFound('Milestone not found');
    if (
      !MILESTONE_PAYABLE.includes(milestone.status) ||
      !milestone.payee ||
      project.status !== PROJECT_STATUS.IN_PROGRESS
    ) {
      throw AppError.conflict('This milestone cannot be paid right now', {
        code: 'MILESTONE_NOT_PAYABLE',
      });
    }
    if (milestone.paymentOrder) {
      throw AppError.conflict('This milestone is already paid', { code: 'ALREADY_PAID' });
    }
    return {
      key: { milestone: milestone._id },
      purpose: PAYMENT_PURPOSE.MILESTONE,
      amountPaisa: milestone.amountPaisa,
      sameTarget: (order) => String(order.milestone) === String(milestone._id),
    };
  }
  const booking = await Booking.findOne({ _id: bookingId, customer: customerId });
  if (!booking) throw AppError.notFound('Booking not found');
  if (!PAYABLE.includes(booking.status) || !booking.worker || !booking.pricing?.totalAmountPaisa) {
    throw AppError.conflict('This booking cannot be paid yet', { code: 'BOOKING_NOT_PAYABLE' });
  }
  if (booking.paymentStatus === BPS.PAID || booking.paymentStatus === BPS.REFUNDED) {
    throw AppError.conflict('This booking is already paid', { code: 'ALREADY_PAID' });
  }
  return {
    key: { booking: booking._id },
    purpose:
      booking.mode === BOOKING_MODE.EMERGENCY ? PAYMENT_PURPOSE.EMERGENCY : PAYMENT_PURPOSE.BOOKING,
    amountPaisa: booking.pricing.totalAmountPaisa,
    sameTarget: (order) => String(order.booking) === String(booking._id),
    afterCreate: () =>
      Booking.updateOne(
        { _id: booking._id, paymentStatus: BPS.UNPAID },
        { $set: { paymentStatus: BPS.PENDING } },
      ),
  };
}

export async function createOrder(customerId, input, idempotencyKey) {
  const gateway = getGateway();

  // Same Idempotency-Key => same order (a retried request must not create a second payment).
  const replay = await PaymentOrder.findOne({ customer: customerId, idempotencyKey });
  if (replay) {
    const sameTarget = input.milestoneId
      ? String(replay.milestone) === String(input.milestoneId)
      : String(replay.booking) === String(input.bookingId);
    if (!sameTarget) {
      throw AppError.conflict('This Idempotency-Key was already used for a different payment', {
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
    }
    return { order: replay, checkoutUrl: replay.checkoutUrl, replayed: true };
  }

  const target = await resolveTarget(customerId, input);

  // One live payment per booking/milestone: refuse a second one while the first is still open.
  const open = await PaymentOrder.findOne({
    ...target.key,
    status: mongoose.trusted({ $in: OPEN_ORDER }),
    expiresAt: mongoose.trusted({ $gt: new Date() }),
  });
  if (open)
    throw AppError.conflict('A payment for this item is already in progress', {
      code: 'PAYMENT_IN_PROGRESS',
      details: { orderId: String(open._id) },
    });

  const order = await PaymentOrder.create({
    customer: customerId,
    purpose: target.purpose,
    ...target.key,
    amountPaisa: target.amountPaisa,
    provider: gateway.name,
    idempotencyKey,
    expiresAt: new Date(Date.now() + env.PAYMENT_ORDER_TTL_MINUTES * 60_000),
  });

  let checkout;
  try {
    checkout = await gateway.createCheckout({ order });
  } catch (err) {
    logger.error({ err, orderId: String(order._id) }, 'Gateway refused to create a checkout');
    await PaymentOrder.updateOne({ _id: order._id }, { $set: { status: OS.FAILED } });
    throw new AppError('The payment provider is not responding. Please try again.', 502, {
      code: 'GATEWAY_ERROR',
    });
  }
  order.providerOrderId = checkout.providerOrderId;
  order.checkoutUrl = checkout.checkoutUrl;
  order.status = OS.PENDING;
  await order.save();
  await target.afterCreate?.();
  return { order, checkoutUrl: checkout.checkoutUrl, replayed: false };
}

export async function getMyOrder(customerId, id) {
  const order = await PaymentOrder.findOne({ _id: id, customer: customerId });
  if (!order) throw AppError.notFound('Payment not found');
  return order;
}

export async function listMyOrders(customerId, { page, limit, status }) {
  const filter = { customer: customerId, ...(status ? { status } : {}) };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    PaymentOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    PaymentOrder.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

// ---- gateway notifications -----------------------------------------------------------------------

const payloadHash = (rawBody) => createHash('sha256').update(rawBody).digest('hex');

// Entry point for gateway webhooks. The signature is verified first; nothing in the body is trusted
// before that. Replays (same eventId) are acknowledged and ignored.
export async function handleWebhook({ rawBody, headers }) {
  const gateway = getGateway();
  const event = gateway.verifyWebhook({ rawBody, headers });
  // "Still undecided at the bank": do nothing, a later notification will settle it.
  if (event.type === 'pending') return { handled: false, reason: 'pending', event };
  return { ...(await applyEvent(gateway.name, event, payloadHash(rawBody))), event };
}

// The customer's browser coming back from the hosted payment page. Same verification as a webhook; the answer
// is only where to send the customer (the frontend re-reads the order itself, nothing here is trusted by it).
export async function handleReturn({ rawBody, headers }) {
  let result;
  try {
    result = await handleWebhook({ rawBody, headers });
  } catch (err) {
    if (err?.isOperational) return { status: 'invalid' };
    throw err;
  }
  const order = await PaymentOrder.findOne({
    provider: getGateway().name,
    providerOrderId: result.event.providerOrderId,
  }).select('status');
  if (!order) return { status: 'invalid' };
  const status =
    order.status === OS.PAID ? 'paid' : result.event.type === 'pending' ? 'pending' : 'failed';
  return { status, orderId: String(order._id) };
}

async function applyEvent(provider, event, hash) {
  const order = await PaymentOrder.findOne({ provider, providerOrderId: event.providerOrderId });
  if (!order) {
    logger.warn({ provider, eventId: event.eventId }, 'Webhook for an unknown payment order');
    return { handled: false, reason: 'unknown_order' };
  }
  if (await PaymentTransaction.exists({ provider, eventId: event.eventId })) {
    return { handled: false, reason: 'duplicate_event' };
  }
  try {
    const result = await withTransaction((session) =>
      applyEventInTransaction(order._id, event, hash, session),
    );
    if (result.paid) await afterPaid(result);
    return { handled: true, status: result.status };
  } catch (err) {
    if (isDuplicateKey(err)) return { handled: false, reason: 'duplicate_event' };
    throw err;
  }
}

async function applyEventInTransaction(orderId, event, hash, session) {
  const order = await PaymentOrder.findById(orderId).session(session);
  const isCapture = event.type === 'capture';
  const mismatch = isCapture && event.amountPaisa !== order.amountPaisa;
  const txStatus = isCapture && !mismatch ? PAYMENT_TX_STATUS.SUCCEEDED : PAYMENT_TX_STATUS.FAILED;

  await PaymentTransaction.create(
    [
      {
        paymentOrder: order._id,
        provider: order.provider,
        eventId: event.eventId,
        type: isCapture ? PAYMENT_TX_TYPE.CAPTURE : PAYMENT_TX_TYPE.FAILURE,
        status: txStatus,
        amountPaisa: event.amountPaisa,
        signatureVerified: event.signatureVerified === true,
        failureCode: mismatch ? 'AMOUNT_MISMATCH' : event.failureCode,
        payloadHash: hash,
        occurredAt: event.occurredAt,
      },
    ],
    { session },
  );

  if (mismatch) {
    logger.error(
      { orderId: String(order._id), expected: order.amountPaisa, got: event.amountPaisa },
      'Payment amount mismatch',
    );
    return { paid: false, status: order.status };
  }
  if (!isCapture) {
    if (OPEN_ORDER.includes(order.status)) {
      order.status = OS.FAILED;
      await order.save({ session });
      if (order.booking) {
        await Booking.updateOne(
          { _id: order.booking, paymentStatus: BPS.PENDING },
          { $set: { paymentStatus: BPS.UNPAID } },
          { session },
        );
      }
    }
    return { paid: false, status: order.status };
  }
  if (order.status === OS.PAID) return { paid: false, status: order.status };

  order.status = OS.PAID;
  order.paidAt = event.occurredAt;
  await order.save({ session });

  // Money arrived for something that is already paid by another order: keep the record and queue a refund
  // for an admin to review. Never mark a booking or milestone paid twice.
  const funded = await markFunded(order, session);
  if (!funded) {
    await Refund.create(
      [
        {
          paymentOrder: order._id,
          ...(order.booking ? { booking: order.booking } : {}),
          customer: order.customer,
          requestedBy: order.customer,
          amountPaisa: order.amountPaisa,
          reason: REFUND_REASON.DUPLICATE_PAYMENT,
          details: 'Created automatically: payment received for something that was already paid',
          status: REFUND_STATUS.REQUESTED,
          idempotencyKey: `auto-dup:${order._id}`,
        },
      ],
      { session },
    );
    return { paid: false, status: OS.PAID, duplicate: true, order };
  }

  if (order.milestone) {
    const settlement = await settleMilestone(order.milestone, { session });
    return {
      paid: true,
      status: OS.PAID,
      order,
      payeeId: settlement.settled ? settlement.workerId : undefined,
      settled: settlement.settled,
    };
  }
  const settlement = await settleBooking(order.booking, { session });
  return { paid: true, status: OS.PAID, order, booking: funded, settled: settlement.settled };
}

// Marks the booking/milestone as paid by this order. Returns the updated document, or null when something
// else already paid for it.
async function markFunded(order, session) {
  if (order.milestone) {
    return ProjectMilestone.findOneAndUpdate(
      { _id: order.milestone, paymentOrder: mongoose.trusted({ $exists: false }) },
      { $set: { paymentOrder: order._id } },
      { returnDocument: 'after', session },
    );
  }
  return Booking.findOneAndUpdate(
    { _id: order.booking, paymentStatus: mongoose.trusted({ $in: [BPS.UNPAID, BPS.PENDING] }) },
    { $set: { paymentStatus: BPS.PAID } },
    { returnDocument: 'after', session },
  );
}

async function afterPaid({ order, booking, payeeId, settled }) {
  const safe = (promise) => promise.catch((err) => logger.warn({ err }, 'Notification failed'));
  await Promise.all([
    safe(
      createNotification({
        userId: order.customer,
        type: 'payment',
        title: 'Payment received',
        body: 'Your payment was received and is held safely until the job is confirmed.',
        entity: order.milestone
          ? { kind: 'milestone', id: order.milestone }
          : { kind: 'booking', id: order.booking },
      }),
    ),
    settled && booking ? notifyWorkerPaid(booking) : Promise.resolve(),
    settled && payeeId ? notifyPayeePaid(payeeId, order.milestone) : Promise.resolve(),
  ]);
}

// Marks open orders past their expiry as expired (run periodically; safe to run often).
export async function expireStaleOrders(now = new Date()) {
  const stale = await PaymentOrder.find({
    status: mongoose.trusted({ $in: OPEN_ORDER }),
    expiresAt: mongoose.trusted({ $lte: now }),
  }).select('_id booking');
  for (const order of stale) {
    await withTransaction(async (session) => {
      const res = await PaymentOrder.updateOne(
        { _id: order._id, status: mongoose.trusted({ $in: OPEN_ORDER }) },
        { $set: { status: OS.EXPIRED } },
        { session },
      );
      if (res.modifiedCount && order.booking) {
        await Booking.updateOne(
          { _id: order.booking, paymentStatus: BPS.PENDING },
          { $set: { paymentStatus: BPS.UNPAID } },
          { session },
        );
      }
    });
  }
  return stale.length;
}
