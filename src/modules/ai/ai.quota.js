import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { AIConversation, AIDesign, AIDiagnosis } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';

// AI calls cost real money, so each customer gets a daily allowance (designs + voice sessions together).
export async function assertDailyQuota(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const filter = { customer: userId, createdAt: mongoose.trusted({ $gte: since }) };
  const [designs, sessions, diagnoses] = await Promise.all([
    AIDesign.countDocuments(filter),
    AIConversation.countDocuments(filter),
    AIDiagnosis.countDocuments(filter),
  ]);
  if (designs + sessions + diagnoses >= env.AI_DAILY_LIMIT_PER_USER) {
    throw AppError.tooManyRequests('Daily AI limit reached, please try again tomorrow');
  }
}
