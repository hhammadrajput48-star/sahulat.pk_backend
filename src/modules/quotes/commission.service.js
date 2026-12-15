import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { CommissionRule } from '../../models/index.js';

// Newest active rule that has already started: a category-specific rule beats the default (no category) rule;
// if no rule exists the COMMISSION_DEFAULT_BPS setting applies.
export async function getCommissionRateBps(categoryId, { session, now = new Date() } = {}) {
  const base = { isActive: true, effectiveFrom: mongoose.trusted({ $lte: now }) };
  const find = (category) =>
    CommissionRule.findOne({ ...base, category })
      .sort({ effectiveFrom: -1 })
      .session(session ?? null);
  const rule = (await find(categoryId)) ?? (await find(null));
  return rule
    ? { rateBps: rule.rateBps, ruleId: rule._id }
    : { rateBps: env.COMMISSION_DEFAULT_BPS, ruleId: null };
}

// All amounts are whole paisa. Commission is rounded DOWN, so any odd paisa stays with the worker and
// commission + earning always equals the total exactly. Example: Rs. 5,000 at 10% => 50000 + 450000.
export function splitAmount(totalPaisa, rateBps) {
  const commissionAmountPaisa = Math.floor((totalPaisa * rateBps) / 10_000);
  return { commissionAmountPaisa, workerEarningPaisa: totalPaisa - commissionAmountPaisa };
}
