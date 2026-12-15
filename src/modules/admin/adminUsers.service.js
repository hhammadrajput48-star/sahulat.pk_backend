import mongoose from 'mongoose';
import { ROLES, USER_STATUS } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { Booking, Complaint, User, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { adminHas } from '../../utils/permissions.js';
import { revokeAllSessions } from '../auth/session.service.js';

const notFound = () => AppError.notFound('User not found');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function presentUser(u) {
  return {
    id: String(u._id),
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    status: u.status,
    statusReason: u.statusReason,
    emailVerified: u.emailVerified,
    phoneVerified: u.phoneVerified,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    ...(u.role === ROLES.ADMIN ? { adminPermissions: u.adminPermissions ?? [] } : {}),
  };
}

export async function listUsers({ page, limit, role, status, q }) {
  const filter = {
    deletedAt: mongoose.trusted({ $exists: false }),
    ...(role ? { role } : {}),
    ...(status ? { status } : {}),
    ...(q
      ? {
          $or: ['fullName', 'email', 'phone'].map((f) => ({
            [f]: mongoose.trusted({ $regex: escapeRegex(q), $options: 'i' }),
          })),
        }
      : {}),
  };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getUser(id) {
  const user = await User.findById(id);
  if (!user) throw notFound();
  const out = presentUser(user);
  if (user.role === ROLES.WORKER) {
    const [profile, bookings, complaints] = await Promise.all([
      WorkerProfile.findOne({ user: id }).select(
        'verificationLevel ratingAverage ratingCount completedJobs isListed availability',
      ),
      Booking.countDocuments({ worker: id }),
      Complaint.countDocuments({ worker: id }),
    ]);
    out.worker = profile && {
      verificationLevel: profile.verificationLevel,
      ratingAverage: profile.ratingAverage,
      ratingCount: profile.ratingCount,
      completedJobs: profile.completedJobs,
      isListed: profile.isListed,
    };
    out.activity = { bookings, complaintsReceived: complaints };
  } else if (user.role === ROLES.CUSTOMER) {
    const [bookings, complaints] = await Promise.all([
      Booking.countDocuments({ customer: id }),
      Complaint.countDocuments({ customer: id }),
    ]);
    out.activity = { bookings, complaintsFiled: complaints };
  }
  return out;
}

// Who may act on whom: never yourself, and only a super admin may act on another admin account.
async function target(actor, id) {
  if (String(actor.id) === String(id)) {
    throw AppError.forbidden('You cannot do this to your own account', { code: 'SELF_ACTION' });
  }
  const user = await User.findById(id);
  if (!user || user.status === USER_STATUS.DELETED) throw notFound();
  if (user.role === ROLES.ADMIN && !adminHas(actor, ADMIN_PERMISSION.SUPER)) {
    throw AppError.forbidden('Only a super admin can manage another admin', {
      code: 'ADMIN_PROTECTED',
    });
  }
  return user;
}

// Suspending logs the user out everywhere at once (all sessions are revoked) and hides a worker from search.
// Their open bookings are NOT cancelled automatically: an admin decides what happens to each one.
export async function suspend(actor, id, reason) {
  const user = await target(actor, id);
  if (user.status === USER_STATUS.SUSPENDED) {
    throw AppError.conflict('This account is already suspended', { code: 'ALREADY_SUSPENDED' });
  }
  const updated = await User.findOneAndUpdate(
    { _id: id, status: mongoose.trusted({ $ne: USER_STATUS.SUSPENDED }) },
    { $set: { status: USER_STATUS.SUSPENDED, statusReason: reason }, $inc: { tokenVersion: 1 } },
    { returnDocument: 'after' },
  );
  if (!updated)
    throw AppError.conflict('This account is already suspended', { code: 'ALREADY_SUSPENDED' });
  await revokeAllSessions(id);
  if (updated.role === ROLES.WORKER) {
    await WorkerProfile.updateOne(
      { user: id },
      { $set: { isListed: false, availability: 'offline' } },
    );
  }
  return updated;
}

export async function reinstate(actor, id, reason) {
  const user = await target(actor, id);
  if (user.status !== USER_STATUS.SUSPENDED) {
    throw AppError.conflict('This account is not suspended', { code: 'NOT_SUSPENDED' });
  }
  const updated = await User.findOneAndUpdate(
    { _id: id, status: USER_STATUS.SUSPENDED },
    { $set: { status: USER_STATUS.ACTIVE, statusReason: reason } },
    { returnDocument: 'after' },
  );
  if (!updated) throw AppError.conflict('This account is not suspended', { code: 'NOT_SUSPENDED' });
  // The worker is listed again, but stays offline until they switch themselves to available.
  if (updated.role === ROLES.WORKER)
    await WorkerProfile.updateOne({ user: id }, { $set: { isListed: true } });
  return updated;
}

// Super admin only. The last super admin can never lose that permission (nobody could manage admins again).
export async function setPermissions(actor, id, permissions) {
  const user = await target(actor, id);
  if (user.role !== ROLES.ADMIN) {
    throw AppError.unprocessable('Validation failed', [
      { field: 'id', message: 'Only admin accounts have permissions' },
    ]);
  }
  const unique = [...new Set(permissions)];
  const wasSuper = (user.adminPermissions ?? []).includes(ADMIN_PERMISSION.SUPER);
  if (wasSuper && !unique.includes(ADMIN_PERMISSION.SUPER)) {
    const supers = await User.countDocuments({
      role: ROLES.ADMIN,
      status: USER_STATUS.ACTIVE,
      adminPermissions: ADMIN_PERMISSION.SUPER,
    });
    if (supers <= 1) {
      throw AppError.conflict('There must always be at least one super admin', {
        code: 'LAST_SUPER_ADMIN',
      });
    }
  }
  const before = user.adminPermissions ?? [];
  // Permission changes take effect immediately: old sessions are revoked so the new rights apply on next login.
  const updated = await User.findOneAndUpdate(
    { _id: id },
    { $set: { adminPermissions: unique }, $inc: { tokenVersion: 1 } },
    { returnDocument: 'after' },
  );
  await revokeAllSessions(id);
  return { user: updated, before };
}
