import mongoose from 'mongoose';
import { AIConversation, AIDesign, AIDiagnosis } from '../../models/index.js';

// Usage monitoring: counts and token totals only. Customers' photos and transcripts are never included.
export async function usageSummary({ days }) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const perDay = (extra = {}) => [
    { $match: { createdAt: { $gte: since } } },
    {
      $group: {
        _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, ...extra },
        count: { $sum: 1 },
        inputTokens: { $sum: { $ifNull: ['$usage.inputTokens', 0] } },
        outputTokens: { $sum: { $ifNull: ['$usage.outputTokens', 0] } },
      },
    },
    { $sort: { '_id.day': 1 } },
  ];
  const [designs, failedDesigns, conversations, confirmed, diagnoses] = await Promise.all([
    AIDesign.aggregate(perDay({ provider: '$provider', model: '$model' })),
    AIDesign.countDocuments({ status: 'failed', createdAt: mongoose.trusted({ $gte: since }) }),
    AIConversation.aggregate(perDay()),
    AIConversation.countDocuments({
      status: 'confirmed',
      createdAt: mongoose.trusted({ $gte: since }),
    }),
    AIDiagnosis.aggregate(perDay()),
  ]);
  const flat = (rows) =>
    rows.map((r) => ({
      ...r._id,
      count: r.count,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
    }));
  const total = (rows) =>
    rows.reduce(
      (a, r) => ({
        count: a.count + r.count,
        inputTokens: a.inputTokens + r.inputTokens,
        outputTokens: a.outputTokens + r.outputTokens,
      }),
      { count: 0, inputTokens: 0, outputTokens: 0 },
    );
  return {
    days,
    designs: { ...total(designs), failed: failedDesigns, perDay: flat(designs) },
    photoDiagnosis: { ...total(diagnoses), perDay: flat(diagnoses) },
    voice: { ...total(conversations), confirmedBookings: confirmed, perDay: flat(conversations) },
  };
}
