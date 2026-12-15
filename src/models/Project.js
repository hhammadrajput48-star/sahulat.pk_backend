import mongoose from 'mongoose';
import { PARTICIPANT_STATUS, PROJECT_STATUS, PROJECT_TYPE, values } from '../config/enums.js';
import {
  addressSnapshotSchema,
  defineModel,
  jsonOptions,
  maxItems,
  paisa,
  ref,
  schemaOptions,
} from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const participantSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true }),
    category: ref('Category'),
    status: { type: String, enum: values(PARTICIPANT_STATUS), default: PARTICIPANT_STATUS.ACTIVE },
    addedBy: ref('User'),
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const disputeSchema = new mongoose.Schema(
  {
    openedBy: ref('User', { required: true }),
    reason: { type: String, required: true, trim: true, maxlength: 2000 },
    openedAt: { type: Date, default: Date.now },
    resolvedBy: ref('User'),
    resolvedAt: Date,
    resolution: { type: String, trim: true, maxlength: 2000 },
  },
  { _id: true, toJSON: jsonOptions() },
);

// Append-only trail of what happened in the project (who did what, when). Capped to the latest 200 entries.
const activitySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, maxlength: 60 },
    by: ref('User'),
    note: { type: String, trim: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const projectSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, required: true, trim: true, maxlength: 4000 },
    type: { type: String, enum: values(PROJECT_TYPE), required: true },
    location: { type: addressSnapshotSchema, required: true },
    budgetPaisa: paisa(),
    status: { type: String, enum: values(PROJECT_STATUS), default: PROJECT_STATUS.DRAFT },
    // Access control for every project endpoint/socket room is derived from customer + active participants.
    participants: { type: [participantSchema], validate: maxItems(50) },
    progressPercent: { type: Number, min: 0, max: 100, default: 0, validate: Number.isInteger },
    startDate: Date,
    targetEndDate: Date,
    completedAt: Date,
    cancelledAt: Date,
    disputes: { type: [disputeSchema], validate: maxItems(20) },
    activity: { type: [activitySchema], validate: maxItems(200) },
  },
  schemaOptions(),
);

projectSchema.pre('validate', function () {
  const ids = this.participants.map((p) => String(p.user));
  if (new Set(ids).size !== ids.length)
    this.invalidate('participants', 'A user can only be added once');
  if (ids.includes(String(this.customer)))
    this.invalidate('participants', 'The customer is already the project owner');
  if (this.startDate && this.targetEndDate && this.targetEndDate < this.startDate) {
    this.invalidate('targetEndDate', 'Target end date cannot be before the start date');
  }
});

projectSchema.index({ customer: 1, status: 1, createdAt: -1 });
projectSchema.index({ 'participants.user': 1, status: 1 });
projectSchema.index({ status: 1, createdAt: -1 });
projectSchema.plugin(preventHardDelete);

export const Project = defineModel('Project', projectSchema);
