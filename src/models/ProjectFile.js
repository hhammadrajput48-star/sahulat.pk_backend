import mongoose from 'mongoose';
import { PROJECT_FILE_KIND, values } from '../config/enums.js';
import { defineModel, fileRefSchema, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const projectFileSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true, immutable: true }),
    uploadedBy: ref('User', { required: true, immutable: true }),
    kind: { type: String, enum: values(PROJECT_FILE_KIND), required: true },
    file: { type: fileRefSchema, required: true },
    task: ref('ProjectTask'),
    milestone: ref('ProjectMilestone'),
    customerOnly: { type: Boolean, default: false },
    deletedAt: Date,
  },
  schemaOptions(),
);

projectFileSchema.index({ project: 1, createdAt: -1 });
projectFileSchema.index(
  { project: 1, task: 1 },
  { partialFilterExpression: { task: { $exists: true } } },
);
projectFileSchema.plugin(preventHardDelete);

export const ProjectFile = defineModel('ProjectFile', projectFileSchema);
