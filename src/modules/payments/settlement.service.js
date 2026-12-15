import {
  BOOKING_PAYMENT_STATUS as PAID,
  BOOKING_STATUS,
  COMMISSION_STATUS,
  LEDGER_DIRECTION,
  LEDGER_REFERENCE_KIND,
  WALLET_TX_TYPE,
} from '../../config/enums.js';
import {
  Booking,
  Commission,
  PaymentOrder,
  Project,
  ProjectMilestone,
} from '../../models/index.js';
import { MILESTONE_STATUS, PAYMENT_ORDER_STATUS } from '../../config/enums.js';
import { getCommissionRateBps, splitAmount } from '../quotes/commission.service.js';
import { postEntry } from '../wallet/ledger.service.js';
import { createNotification } from '../notifications/notifications.service.js';

// Moves the worker's share into their wallet. It happens only when BOTH are true: the customer has
// confirmed the work (booking completed) and the platform holds the customer's verified payment.
// Safe to call any number of times: the Commission record is unique per booking and the ledger entry
// uses a fixed idempotency key, so the worker can never be paid twice for the same booking.
// Call inside a MongoDB transaction (pass the session).
export async function settleBooking(bookingId, { session }) {
  const booking = await Booking.findById(bookingId).session(session);
  if (!booking) return { settled: false, reason: 'booking_not_found' };
  if (booking.status !== BOOKING_STATUS.COMPLETED)
    return { settled: false, reason: 'not_completed' };
  if (booking.paymentStatus !== PAID.PAID) return { settled: false, reason: 'not_paid' };
  const p = booking.pricing;
  if (
    !booking.worker ||
    !p?.totalAmountPaisa ||
    p.commissionAmountPaisa === undefined ||
    p.commissionAmountPaisa === null
  ) {
    return { settled: false, reason: 'no_pricing' };
  }

  const already = await Commission.findOne({ booking: booking._id }).session(session);
  if (already) return { settled: false, reason: 'already_settled', commission: already };

  const { entry } = await postEntry({
    userId: booking.worker,
    type: WALLET_TX_TYPE.EARNING,
    direction: LEDGER_DIRECTION.CREDIT,
    amountPaisa: p.workerEarningPaisa,
    reference: { kind: LEDGER_REFERENCE_KIND.BOOKING, id: booking._id },
    idempotencyKey: `earning:${booking._id}`,
    description: `Earning for booking ${booking._id}`,
    session,
  });
  const [commission] = await Commission.create(
    [
      {
        booking: booking._id,
        worker: booking.worker,
        category: booking.category,
        grossAmountPaisa: p.totalAmountPaisa,
        rateBps: p.commissionRateBps ?? 0,
        commissionAmountPaisa: p.commissionAmountPaisa,
        workerEarningPaisa: p.workerEarningPaisa,
        status: COMMISSION_STATUS.SETTLED,
        settledAt: new Date(),
        earningTransaction: entry._id,
      },
    ],
    { session },
  );
  return { settled: true, commission, entry };
}

// Best-effort heads-up to the worker after the transaction committed.
export async function notifyWorkerPaid(booking) {
  try {
    await createNotification({
      userId: booking.worker,
      type: 'payment',
      title: 'Payment added to your wallet',
      body: 'Your earning for a completed job is now in your wallet.',
      entity: { kind: 'booking', id: booking._id },
    });
  } catch {
    /* notifications must never break a finished payment */
  }
}

// Same idea for a project milestone: the worker (payee) is paid when the customer has APPROVED the work
// AND the platform holds a verified payment for it. Safe to call repeatedly (fixed ledger key + the
// status change only happens once).
export async function settleMilestone(milestoneId, { session }) {
  const milestone = await ProjectMilestone.findById(milestoneId).session(session);
  if (!milestone) return { settled: false, reason: 'milestone_not_found' };
  if (milestone.status !== MILESTONE_STATUS.APPROVED)
    return { settled: false, reason: 'not_approved' };
  if (!milestone.paymentOrder || !milestone.payee) return { settled: false, reason: 'not_funded' };
  const order = await PaymentOrder.findById(milestone.paymentOrder).session(session);
  if (order?.status !== PAYMENT_ORDER_STATUS.PAID) return { settled: false, reason: 'not_funded' };

  const project = await Project.findById(milestone.project).session(session);
  const participant = project?.participants.find((p) => String(p.user) === String(milestone.payee));
  const { rateBps } = await getCommissionRateBps(participant?.category, { session });
  const { commissionAmountPaisa, workerEarningPaisa } = splitAmount(milestone.amountPaisa, rateBps);

  // Only one caller can move approved -> paid; everyone else sees "already settled".
  const claimed = await ProjectMilestone.findOneAndUpdate(
    { _id: milestone._id, status: MILESTONE_STATUS.APPROVED },
    {
      $set: {
        status: MILESTONE_STATUS.PAID,
        paidAt: new Date(),
        commissionRateBps: rateBps,
        commissionAmountPaisa,
        workerEarningPaisa,
      },
    },
    { returnDocument: 'after', session },
  );
  if (!claimed) return { settled: false, reason: 'already_settled' };
  if (workerEarningPaisa > 0) {
    const { entry } = await postEntry({
      userId: milestone.payee,
      type: WALLET_TX_TYPE.EARNING,
      direction: LEDGER_DIRECTION.CREDIT,
      amountPaisa: workerEarningPaisa,
      reference: { kind: LEDGER_REFERENCE_KIND.MILESTONE, id: milestone._id },
      idempotencyKey: `milestone-earning:${milestone._id}`,
      description: `Earning for milestone ${milestone._id}`,
      session,
    });
    await ProjectMilestone.updateOne(
      { _id: milestone._id },
      { $set: { earningTransaction: entry._id } },
      { session },
    );
  }
  return { settled: true, milestone: claimed, workerId: milestone.payee };
}

export async function notifyPayeePaid(userId, milestoneId) {
  try {
    await createNotification({
      userId,
      type: 'payment',
      title: 'Milestone payment added to your wallet',
      body: 'Your earning for an approved milestone is now in your wallet.',
      entity: { kind: 'milestone', id: milestoneId },
    });
  } catch {
    /* never break a finished payment */
  }
}
