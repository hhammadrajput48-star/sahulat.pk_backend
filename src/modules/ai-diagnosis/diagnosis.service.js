import { logger } from '../../config/logger.js';
import { getAiProvider } from '../../integrations/ai/index.js';
import { AIDiagnosis, Category } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { assertDailyQuota } from '../ai/ai.quota.js';
import { IMAGE_MIMES, sanitizeOnly } from '../files/files.service.js';

const clean = (text) =>
  String(text)
    .replace(/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();

// "What is wrong in this photo?" The photo is cleaned (metadata removed), analysed in memory and then
// dropped: it is never stored. The result only SUGGESTS a category and wording; nothing is booked.
export async function diagnosePhoto(userId, upload) {
  await assertDailyQuota(userId);
  const provider = getAiProvider();
  const image = await sanitizeOnly(upload, { allowed: IMAGE_MIMES });
  const categories = await Category.find({ isActive: true }).select('name').limit(60).lean();
  const list = categories.map((c) => ({ id: String(c._id), name: c.name }));

  let result;
  try {
    result = await provider.diagnosePhoto({ image, categories: list });
  } catch (err) {
    logger.error({ err }, 'AI photo diagnosis failed');
    throw err?.isOperational
      ? err
      : AppError.serviceUnavailable('Could not analyse the photo', { code: 'AI_UNAVAILABLE' });
  }

  // The category must be one we really offered; anything else the AI says is ignored.
  const category = list.find((c) => c.id === result.categoryId) ?? null;
  const summary = clean(result.summary);
  const detected = result.detected.map(clean).filter(Boolean);
  await AIDiagnosis.create({
    customer: userId,
    category: category?.id,
    suitable: result.suitable,
    urgency: result.urgency,
    summary,
    detected,
    provider: provider.name,
    model: provider.model,
    usage: result.usage,
  });

  if (!result.suitable) {
    throw AppError.unprocessable('This photo cannot be used', [
      { field: 'file', message: summary },
    ]);
  }
  return {
    summary,
    category,
    urgency: result.urgency,
    detected,
    // Ready-to-use values for the normal booking form. The customer still reviews and submits it.
    suggestedBooking: {
      categoryId: category?.id ?? null,
      title: summary.slice(0, 100),
      description: summary,
    },
    // Dangerous problems should use the emergency flow instead of a normal booking.
    useEmergencyBooking: result.urgency === 'emergency',
  };
}
