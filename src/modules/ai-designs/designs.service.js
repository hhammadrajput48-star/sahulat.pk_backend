import mongoose from 'mongoose';
import { AI_JOB_STATUS } from '../../config/enums.js';
import { logger } from '../../config/logger.js';
import { getAiProvider } from '../../integrations/ai/index.js';
import { getStorage } from '../../integrations/storage/index.js';
import { AIDesign, Booking } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { assertDailyQuota } from '../ai/ai.quota.js';
import { createBooking } from '../bookings/bookings.service.js';
import { IMAGE_MIMES, processUpload, removeStored } from '../files/files.service.js';

const notFound = () => AppError.notFound('Design not found');

async function readStored(file) {
  const stream = await getStorage().getStream({ publicId: file.publicId, mimeType: file.mimeType });
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// AI text is untrusted: strip anything that could look like markup before it is stored or reused.
const clean = (text) =>
  String(text)
    .replace(/[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();

export async function createDesign(userId, input, upload) {
  await assertDailyQuota(userId);
  const provider = getAiProvider();

  // The photo is re-encoded first (EXIF/GPS removed); only that clean copy is ever sent to the AI provider.
  const image = await processUpload(upload, { folder: `ai/${userId}`, allowed: IMAGE_MIMES });
  let design;
  try {
    design = await AIDesign.create({
      customer: userId,
      image,
      eventType: input.eventType,
      budgetPaisa: input.budgetPaisa,
      preferences: { style: input.style, colors: input.colors ?? [], notes: input.notes },
      status: AI_JOB_STATUS.PROCESSING,
      provider: provider.name,
      model: provider.model,
    });
  } catch (err) {
    await removeStored(image);
    throw err;
  }

  try {
    const buffer = await readStored(image);
    const result = await provider.generateDecorations({
      image: { buffer, mimeType: image.mimeType },
      eventType: input.eventType,
      budgetPaisa: input.budgetPaisa,
      preferences: design.preferences,
    });
    design.photoAnalysis = {
      suitable: result.photoCheck.suitable,
      description: clean(result.photoCheck.description),
      detected: result.photoCheck.detected.map(clean).filter(Boolean),
    };
    if (!result.photoCheck.suitable) {
      design.usage = result.usage;
      design.status = AI_JOB_STATUS.FAILED;
      design.errorMessage = design.photoAnalysis.description.slice(0, 200);
      await design.save();
      throw AppError.unprocessable('This photo cannot be used', [
        { field: 'file', message: design.photoAnalysis.description },
      ]);
    }
    design.suggestions = result.suggestions.map((s) => ({
      title: clean(s.title),
      description: clean(s.description),
      items: s.items.map(clean).filter(Boolean),
      ...(s.estimatedBudgetPaisa !== undefined
        ? { estimatedBudgetPaisa: s.estimatedBudgetPaisa }
        : {}),
    }));
    design.usage = result.usage;
    design.status = AI_JOB_STATUS.COMPLETED;
    await design.save();
  } catch (err) {
    if (design.status === AI_JOB_STATUS.FAILED) throw err; // photo rejected by the AI check, already recorded
    logger.error({ err, designId: String(design._id) }, 'AI decoration failed');
    design.status = AI_JOB_STATUS.FAILED;
    design.errorMessage = err?.isOperational ? err.message.slice(0, 200) : 'Generation failed';
    await design.save();
    throw err?.isOperational
      ? err
      : AppError.serviceUnavailable('Could not generate suggestions', { code: 'AI_UNAVAILABLE' });
  }
  return design;
}

export async function listDesigns(userId, { page, limit }) {
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    AIDesign.find({ customer: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AIDesign.countDocuments({ customer: userId }),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getDesign(userId, id) {
  const design = await AIDesign.findOne({ _id: id, customer: userId });
  if (!design) throw notFound();
  return design;
}

export async function selectSuggestion(userId, id, suggestionId) {
  const design = await AIDesign.findOneAndUpdate(
    {
      _id: id,
      customer: userId,
      status: AI_JOB_STATUS.COMPLETED,
      booking: mongoose.trusted({ $exists: false }),
      'suggestions._id': suggestionId,
    },
    { $set: { selectedSuggestion: suggestionId, selectedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!design) {
    await getDesign(userId, id); // 404 when it is not theirs
    throw AppError.conflict('This design cannot be changed or the suggestion does not exist', {
      code: 'CANNOT_SELECT',
    });
  }
  return design;
}

// "Request a worker quote": turns the chosen suggestion into an ordinary OPEN booking that workers can quote
// on. The price shown is the AI's estimate only; the real price is whatever a worker quotes and the customer accepts.
export async function requestQuote(userId, id, { categoryId, addressId, scheduledFor }) {
  const design = await getDesign(userId, id);
  if (!design.selectedSuggestion) {
    throw AppError.conflict('Select a suggestion first', { code: 'NO_SELECTION' });
  }
  if (design.booking) {
    throw AppError.conflict('A quote was already requested for this design', {
      code: 'ALREADY_REQUESTED',
    });
  }
  const s = design.suggestions.id(design.selectedSuggestion);
  const description = clean(
    [
      `Event: ${design.eventType}. Chosen design: ${s.title}.`,
      s.description,
      s.items?.length ? `Items: ${s.items.join(', ')}.` : '',
      'Budget shown is an AI estimate, not a final price.',
    ]
      .filter(Boolean)
      .join(' '),
  ).slice(0, 2000);

  const booking = await createBooking(userId, {
    categoryId,
    addressId,
    title: `Decoration: ${s.title}`.slice(0, 150),
    description,
    ...(scheduledFor ? { scheduledFor } : { isFlexibleSchedule: true }),
    ...((design.budgetPaisa ?? s.estimatedBudgetPaisa) !== undefined
      ? { budgetPaisa: design.budgetPaisa ?? s.estimatedBudgetPaisa }
      : {}),
  });

  const linked = await AIDesign.findOneAndUpdate(
    { _id: id, booking: mongoose.trusted({ $exists: false }) },
    { $set: { booking: booking._id } },
    { returnDocument: 'after' },
  );
  if (!linked) {
    // Two requests raced: keep only the first booking.
    await Booking.updateOne({ _id: booking._id }, { $set: { status: 'cancelled' } });
    throw AppError.conflict('A quote was already requested for this design', {
      code: 'ALREADY_REQUESTED',
    });
  }
  return { design: linked, booking };
}
