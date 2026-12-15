import mongoose from 'mongoose';
import {
  COMPLAINT_OUTCOME,
  COMPLAINT_STATUS,
  DOCUMENT_STATUS,
  DOCUMENT_TYPE,
  VERIFICATION_LEVEL as V,
} from '../../config/enums.js';
import {
  Complaint,
  User,
  WorkerDocument,
  WorkerProfile,
  WorkerVerification,
} from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { createNotification } from '../notifications/notifications.service.js';

// Guard rails for the top level. A human admin still makes the decision; these only stop a "trusted" badge
// being given to somebody the numbers do not support. Nothing here ever verifies anybody automatically.
export const TRUSTED_RULES = { minCompletedJobs: 10, minRating: 4, complaintLookbackDays: 180 };
const IDENTITY_DOCS = [DOCUMENT_TYPE.CNIC_FRONT, DOCUMENT_TYPE.CNIC_BACK, DOCUMENT_TYPE.SELFIE];
const notFound = () => AppError.notFound('Worker not found');

async function evidenceFor(userId, profile) {
  const since = new Date(Date.now() - TRUSTED_RULES.complaintLookbackDays * 86_400_000);
  const [docs, upheld, open] = await Promise.all([
    WorkerDocument.find({ user: userId, status: DOCUMENT_STATUS.APPROVED }).select('type').lean(),
    // upheld complaints that were not overturned on appeal
    Complaint.countDocuments({
      worker: userId,
      'decision.outcome': mongoose.trusted({
        $in: [COMPLAINT_OUTCOME.UPHELD, COMPLAINT_OUTCOME.PARTIALLY_UPHELD],
      }),
      'decision.decidedAt': mongoose.trusted({ $gte: since }),
      'appeal.status': mongoose.trusted({ $ne: 'upheld' }),
    }),
    Complaint.countDocuments({
      worker: userId,
      status: mongoose.trusted({
        $in: [COMPLAINT_STATUS.UNDER_INVESTIGATION, COMPLAINT_STATUS.APPEALED],
      }),
    }),
  ]);
  const approved = new Set(docs.map((d) => d.type));
  return {
    completedJobs: profile.completedJobs,
    ratingAverage: profile.ratingAverage,
    ratingCount: profile.ratingCount,
    approvedIdentityDocuments: IDENTITY_DOCS.filter((t) => approved.has(t)),
    missingIdentityDocuments: IDENTITY_DOCS.filter((t) => !approved.has(t)),
    upheldComplaintsRecent: upheld,
    complaintsInProgress: open,
  };
}

export async function getVerification(userId) {
  const [profile, verification] = await Promise.all([
    WorkerProfile.findOne({ user: userId, deletedAt: null }),
    WorkerVerification.findOne({ user: userId }),
  ]);
  if (!profile || !verification) throw notFound();
  return {
    level: verification.level,
    identityVerified: verification.identityVerified,
    skillsVerified: verification.skillsVerified,
    lastReviewedAt: verification.lastReviewedAt,
    history: verification.history,
    evidence: await evidenceFor(userId, profile),
    trustedRules: TRUSTED_RULES,
  };
}

export async function queue({ page, limit, level }) {
  const { skip } = toPagination({ page, limit });
  const filter = { level };
  const [items, total] = await Promise.all([
    WorkerVerification.find(filter)
      .sort({ updatedAt: 1 })
      .skip(skip)
      .limit(limit)
      .populate('user', 'fullName'),
    WorkerVerification.countDocuments(filter),
  ]);
  return {
    items: items.map((v) => ({
      userId: String(v.user?._id ?? v.user),
      fullName: v.user?.fullName,
      level: v.level,
      identityVerified: v.identityVerified,
      skillsVerified: v.skillsVerified,
      updatedAt: v.updatedAt,
    })),
    meta: pageMeta({ page, limit, total }),
  };
}

const unmet = (field, message) =>
  AppError.conflict(message, { code: 'VERIFICATION_REQUIREMENT', details: [{ field, message }] });

export async function update(adminId, userId, { level, identityVerified, skillsVerified, reason }) {
  const [profile, user] = await Promise.all([
    WorkerProfile.findOne({ user: userId, deletedAt: null }),
    User.findById(userId).select('status'),
  ]);
  if (!profile || !user) throw notFound();
  const evidence = await evidenceFor(userId, profile);

  const result = await withTransaction(async (session) => {
    const v = await WorkerVerification.findOne({ user: userId }).session(session);
    if (!v) throw notFound();
    const from = v.level;

    if (identityVerified === true && evidence.missingIdentityDocuments.length) {
      throw unmet(
        'identityVerified',
        `Approve these documents first: ${evidence.missingIdentityDocuments.join(', ')}`,
      );
    }
    if (identityVerified !== undefined) v.identityVerified = identityVerified;
    if (skillsVerified !== undefined) v.skillsVerified = skillsVerified;

    const target = level ?? v.level;
    // Requirements apply when an admin ASKS for a higher level. If the flags are removed without asking for a
    // level, the worker is simply moved down (below).
    if (
      level !== undefined &&
      [V.VERIFIED, V.TRUSTED].includes(level) &&
      !(v.identityVerified && v.skillsVerified)
    ) {
      throw unmet('level', 'Identity and skills must both be verified first');
    }
    if (level === V.TRUSTED) {
      if (evidence.completedJobs < TRUSTED_RULES.minCompletedJobs) {
        throw unmet(
          'level',
          `Trusted needs at least ${TRUSTED_RULES.minCompletedJobs} completed jobs`,
        );
      }
      if (evidence.ratingCount === 0 || evidence.ratingAverage < TRUSTED_RULES.minRating) {
        throw unmet(
          'level',
          `Trusted needs an average rating of at least ${TRUSTED_RULES.minRating}`,
        );
      }
      if (evidence.upheldComplaintsRecent > 0 || evidence.complaintsInProgress > 0) {
        throw unmet('level', 'Trusted is not possible with upheld or unfinished complaints');
      }
    }
    // Losing identity/skills verification also drops a verified/trusted worker back to "under review".
    let finalLevel = target;
    if ([V.VERIFIED, V.TRUSTED].includes(finalLevel) && !(v.identityVerified && v.skillsVerified))
      finalLevel = V.UNDER_REVIEW;
    v.level = finalLevel;
    v.reviewer = adminId;
    v.lastReviewedAt = new Date();
    if (finalLevel !== from) {
      v.history.push({ from, to: finalLevel, changedBy: adminId, reason, at: new Date() });
      if (v.history.length > 100) v.history.splice(0, v.history.length - 100);
    }
    await v.save({ session });
    await WorkerProfile.updateOne(
      { _id: profile._id },
      { $set: { verificationLevel: finalLevel } },
      { session },
    );
    return { v, from };
  });

  if (result.v.level !== result.from) {
    try {
      await createNotification({
        userId,
        type: 'verification',
        title: 'Your verification level changed',
        body: `Your level is now "${result.v.level.replace('_', ' ')}".`,
        entity: { kind: 'worker', id: userId },
      });
    } catch {
      /* a failed notification never undoes a decision */
    }
  }
  return { ...result, evidence };
}
