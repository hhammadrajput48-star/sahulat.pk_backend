import { Category, Commission, CommissionRule } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';

const paged = async (Model, filter, { page, limit }, sort = { createdAt: -1 }) => {
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Model.find(filter).sort(sort).skip(skip).limit(limit),
    Model.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
};

export const listMyCommissions = (workerId, q) =>
  paged(Commission, { worker: workerId, ...(q.status ? { status: q.status } : {}) }, q);

export const adminListCommissions = (q) =>
  paged(
    Commission,
    { ...(q.status ? { status: q.status } : {}), ...(q.worker ? { worker: q.worker } : {}) },
    q,
  );

export const listRules = (q) =>
  paged(
    CommissionRule,
    {
      ...(q.category ? { category: q.category } : {}),
      ...(q.active ? { isActive: q.active === 'true' } : {}),
    },
    q,
    { effectiveFrom: -1 },
  );

// A new rate applies to bookings priced from its start time onwards. Old bookings keep the rate they
// were priced with (it is stored on the booking), so history is never rewritten.
export async function createRule(adminId, { category, rateBps, effectiveFrom, note }) {
  if (category && !(await Category.exists({ _id: category }))) {
    throw AppError.notFound('Category not found');
  }
  const start = effectiveFrom ?? new Date();
  if (start.getTime() < Date.now() - 60_000) {
    throw AppError.unprocessable('A commission rule cannot start in the past', [
      { field: 'body.effectiveFrom', message: 'Must be now or later' },
    ]);
  }
  return CommissionRule.create({
    category: category ?? undefined,
    rateBps,
    effectiveFrom: start,
    note,
    createdBy: adminId,
  });
}

export async function deactivateRule(id) {
  const rule = await CommissionRule.findOneAndUpdate(
    { _id: id },
    { $set: { isActive: false } },
    { returnDocument: 'after' },
  );
  if (!rule) throw AppError.notFound('Commission rule not found');
  return rule;
}
