import mongoose from 'mongoose';
import { DOCUMENT_STATUS, DOCUMENT_TYPE, values } from '../config/enums.js';
import { defineModel, fileRefSchema, ref, schemaOptions } from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

// Identity / skill documents (e.g. CNIC). Always private: accessed only via signed URLs after an
// authorization check. The CNIC number itself is intentionally NOT stored.
const workerDocumentSchema = new mongoose.Schema(
  {
    workerProfile: ref('WorkerProfile', { required: true }),
    user: ref('User', { required: true }),
    type: { type: String, enum: values(DOCUMENT_TYPE), required: true },
    file: { type: fileRefSchema, required: true },
    status: { type: String, enum: values(DOCUMENT_STATUS), default: DOCUMENT_STATUS.PENDING },
    reviewedBy: ref('User'),
    reviewedAt: Date,
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    expiresAt: Date,
  },
  schemaOptions(),
);

workerDocumentSchema.pre('validate', function () {
  if (this.file && this.file.access !== 'private')
    this.invalidate('file.access', 'Worker documents must be private');
  if (this.status === DOCUMENT_STATUS.REJECTED && !this.rejectionReason) {
    this.invalidate('rejectionReason', 'A rejection reason is required');
  }
});

workerDocumentSchema.index({ workerProfile: 1, type: 1, createdAt: -1 });
workerDocumentSchema.index({ status: 1, createdAt: 1 });
workerDocumentSchema.index({ user: 1 });
workerDocumentSchema.plugin(preventHardDelete);

export const WorkerDocument = defineModel('WorkerDocument', workerDocumentSchema);
