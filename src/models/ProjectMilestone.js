import mongoose from 'mongoose';
import { MILESTONE_STATUS, values } from '../config/enums.js';
import { defineModel, paisa, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const projectMilestoneSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true, immutable: true }),
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 2000 },
    order: { type: Number, required: true, min: 1, validate: Number.isInteger },
    amountPaisa: paisa({ required: true, min: 1 }),
    payee: ref('User'), // worker who receives this milestone's payment
    dueDate: Date,
    status: { type: String, enum: values(MILESTONE_STATUS), default: MILESTONE_STATUS.PENDING },
    submittedAt: Date,
    approvedAt: Date,
    approvedBy: ref('User'),
    paymentOrder: ref('PaymentOrder'),
    rejectionReason: { type: String, trim: true, maxlength: 1000 },
    // Set when the customer's verified payment for this milestone arrives (money is then held by the platform).
    // Cleared never: refunds are tracked on the payment order.
    paidAt: Date,
    // Snapshot taken when the worker is paid, so later rate changes never rewrite history.
    commissionRateBps: { type: Number, min: 0, max: 10_000, validate: Number.isInteger },
    commissionAmountPaisa: paisa(),
    workerEarningPaisa: paisa(),
    earningTransaction: ref('WalletTransaction'),
  },
  schemaOptions(),
);

projectMilestoneSchema.index({ project: 1, order: 1 }, { unique: true });
projectMilestoneSchema.index({ project: 1, status: 1 });
projectMilestoneSchema.index({ payee: 1, status: 1 });
projectMilestoneSchema.plugin(preventHardDelete);

export const ProjectMilestone = defineModel('ProjectMilestone', projectMilestoneSchema);
