import mongoose from 'mongoose';
import { TASK_PRIORITY, TASK_STATUS, values } from '../config/enums.js';
import { defineModel, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const projectTaskSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true, immutable: true }),
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 2000 },
    assignedTo: ref('User'),
    createdBy: ref('User', { required: true }),
    status: { type: String, enum: values(TASK_STATUS), default: TASK_STATUS.TODO },
    priority: { type: String, enum: values(TASK_PRIORITY), default: TASK_PRIORITY.NORMAL },
    deadline: Date,
    // Relative weight used to compute project progress from completed tasks.
    weight: { type: Number, min: 1, max: 100, default: 1, validate: Number.isInteger },
    order: { type: Number, default: 0 },
    completedAt: Date,
  },
  schemaOptions(),
);

projectTaskSchema.index({ project: 1, status: 1, order: 1 });
projectTaskSchema.index({ assignedTo: 1, status: 1, deadline: 1 });
projectTaskSchema.plugin(preventHardDelete);

export const ProjectTask = defineModel('ProjectTask', projectTaskSchema);
