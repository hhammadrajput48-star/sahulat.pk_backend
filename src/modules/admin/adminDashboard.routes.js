import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import {
  ADMIN_PERMISSION as P,
  COMPLAINT_STATUS,
  DOCUMENT_STATUS,
  PAYOUT_STATUS,
  REFUND_STATUS,
  REVIEW_STATUS,
} from '../../config/enums.js';
import {
  Booking,
  Complaint,
  Payout,
  Refund,
  Review,
  User,
  WorkerDocument,
} from '../../models/index.js';
import mongoose from 'mongoose';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { sendSuccess } from '../../utils/response.js';
import { adminHas } from '../../utils/permissions.js';

const group = async (Model, field, match = {}) => {
  const rows = await Model.aggregate([
    { $match: match },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r.count]));
};
const count = (Model, filter) => Model.countDocuments(filter);
const inList = (list) => mongoose.trusted({ $in: list });

// A summary of what needs attention. Each section is included ONLY if this admin holds that permission.
export const adminDashboardRouter = Router();
adminDashboardRouter.use(authenticate, authorize(ROLES.ADMIN));
adminDashboardRouter.get('/', async (req, res) => {
  const can = (...p) => adminHas(req.user, ...p);
  const data = {};
  const jobs = [];
  const add = (key, run) => jobs.push(run().then((v) => (data[key] = v)));

  if (can(P.USERS)) {
    add('users', async () => ({
      byRole: await group(User, 'role'),
      byStatus: await group(User, 'status'),
    }));
  }
  if (can(P.BOOKINGS)) {
    add('bookings', async () => ({ byStatus: await group(Booking, 'status') }));
  }
  if (can(P.WORKERS_VERIFY)) {
    add('verification', async () => ({
      documentsPending: await count(WorkerDocument, { status: DOCUMENT_STATUS.PENDING }),
    }));
  }
  if (can(P.COMPLAINTS)) {
    add('complaints', async () => ({
      awaitingWorker: await count(Complaint, { status: COMPLAINT_STATUS.AWAITING_WORKER_RESPONSE }),
      overdueResponses: await count(Complaint, {
        status: COMPLAINT_STATUS.AWAITING_WORKER_RESPONSE,
        responseDueAt: mongoose.trusted({ $lt: new Date() }),
      }),
      underInvestigation: await count(Complaint, { status: COMPLAINT_STATUS.UNDER_INVESTIGATION }),
      appealsPending: await count(Complaint, { status: COMPLAINT_STATUS.APPEALED }),
      reviewsFlagged: await count(Review, { status: REVIEW_STATUS.FLAGGED }),
    }));
  }
  if (can(P.FINANCE)) {
    add('finance', async () => ({
      payoutsRequested: await count(Payout, {
        status: inList([PAYOUT_STATUS.REQUESTED, PAYOUT_STATUS.APPROVED]),
      }),
      refundsRequested: await count(Refund, { status: REFUND_STATUS.REQUESTED }),
    }));
  }
  await Promise.all(jobs);
  return sendSuccess(res, { data: { dashboard: data } });
});
