import mongoose from 'mongoose';
import {
  DOCUMENT_STATUS as D,
  DOCUMENT_TYPE,
  VERIFICATION_LEVEL as V,
} from '../../config/enums.js';
import { WorkerDocument, WorkerProfile, WorkerVerification } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { DOCUMENT_MIMES, processUpload, removeStored } from '../files/files.service.js';

export const MAX_DOCUMENTS = 20;
const IDENTITY_TYPES = [DOCUMENT_TYPE.CNIC_FRONT, DOCUMENT_TYPE.CNIC_BACK, DOCUMENT_TYPE.SELFIE];

// First submission moves the worker from "registered" to "documents_submitted". Admin review (verified /
// trusted) is a human decision and is never triggered automatically.
async function markDocumentsSubmitted(profileId, session) {
  const now = new Date();
  await WorkerVerification.updateOne(
    { workerProfile: profileId, level: V.REGISTERED },
    {
      $set: { level: V.DOCUMENTS_SUBMITTED },
      $push: {
        history: {
          $each: [
            {
              from: V.REGISTERED,
              to: V.DOCUMENTS_SUBMITTED,
              reason: 'Documents submitted',
              at: now,
            },
          ],
          $slice: -100,
        },
      },
    },
    { session },
  );
  await WorkerProfile.updateOne(
    { _id: profileId, verificationLevel: V.REGISTERED },
    { $set: { verificationLevel: V.DOCUMENTS_SUBMITTED } },
    { session },
  );
}

export async function submitDocument(userId, { type }, upload) {
  const profile = await WorkerProfile.findOne({ user: userId, deletedAt: null });
  if (!profile) throw AppError.notFound('Worker profile not found');

  if ((await WorkerDocument.countDocuments({ user: userId })) >= MAX_DOCUMENTS) {
    throw AppError.conflict(`You can upload up to ${MAX_DOCUMENTS} documents`, {
      code: 'DOCUMENT_LIMIT',
    });
  }
  if (
    IDENTITY_TYPES.includes(type) &&
    (await WorkerDocument.exists({
      user: userId,
      type,
      status: mongoose.trusted({ $in: [D.PENDING, D.APPROVED] }),
    }))
  ) {
    throw AppError.conflict(
      'You have already submitted this document. Remove it first or wait for the review.',
      {
        code: 'DOCUMENT_EXISTS',
      },
    );
  }

  const file = await processUpload(upload, {
    folder: `worker-documents/${userId}`,
    allowed: DOCUMENT_MIMES,
  });
  try {
    return await withTransaction(async (session) => {
      const [document] = await WorkerDocument.create(
        [{ workerProfile: profile._id, user: userId, type, file }],
        {
          session,
        },
      );
      await markDocumentsSubmitted(profile._id, session);
      return document;
    });
  } catch (err) {
    await removeStored(file);
    throw err;
  }
}

export const listOwnDocuments = (userId) =>
  WorkerDocument.find({ user: userId }).sort({ createdAt: -1 });

// Workers may withdraw a document that has not been approved (their right to have a rejected CNIC scan deleted).
export async function deleteOwnDocument(userId, id) {
  const document = await WorkerDocument.findOne({ _id: id, user: userId });
  if (!document) throw AppError.notFound('Document not found');
  if (document.status === D.APPROVED) {
    throw AppError.conflict('An approved document cannot be removed', { code: 'DOCUMENT_LOCKED' });
  }
  // Explicit, deliberate hard delete (the model blocks accidental ones).
  await WorkerDocument.deleteOne({ _id: document._id }).setOptions({ allowHardDelete: true });
  await removeStored(document.file);
}

// ---------- admin review ----------

export async function listForAdmin({ page, limit, status, type }) {
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    WorkerDocument.find(filter)
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .populate('user', 'fullName'),
    WorkerDocument.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getForAdmin(id) {
  const document = await WorkerDocument.findById(id).populate('user', 'fullName');
  if (!document) throw AppError.notFound('Document not found');
  return document;
}

export async function decide(adminId, id, { decision, reason }) {
  if (!(await WorkerDocument.exists({ _id: id }))) throw AppError.notFound('Document not found');
  const approved = decision === 'approve';
  const document = await WorkerDocument.findOneAndUpdate(
    { _id: id, status: D.PENDING },
    {
      $set: {
        status: approved ? D.APPROVED : D.REJECTED,
        reviewedBy: adminId,
        reviewedAt: new Date(),
        ...(approved ? {} : { rejectionReason: reason }),
      },
    },
    { returnDocument: 'after' },
  );
  if (!document)
    throw AppError.conflict('This document has already been reviewed', {
      code: 'ALREADY_REVIEWED',
    });
  return document;
}
