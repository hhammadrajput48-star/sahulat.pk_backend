import { z } from 'zod';

// Whatever an AI provider returns is UNTRUSTED text. It is parsed and checked against these schemas before
// anything is saved; unknown fields are dropped and out-of-range values are rejected.
const text = (max) => z.string().trim().min(1).max(max);

const detected = z.array(text(60)).max(20).default([]);

export const decorationResultSchema = z
  .object({
    // The AI first checks what the photo shows; unusable photos get no suggestions.
    photoCheck: z.object({ suitable: z.boolean(), description: text(500), detected }),
    suggestions: z
      .array(
        z.object({
          title: text(150),
          description: text(3000),
          items: z.array(text(150)).max(40).default([]),
          estimatedBudgetPaisa: z.number().int().min(0).max(1_000_000_000).optional(),
        }),
      )
      .max(3)
      .default([]),
  })
  .refine((r) => !r.photoCheck.suitable || r.suggestions.length >= 1, 'No suggestions returned');

export const diagnosisSchema = z.object({
  suitable: z.boolean(),
  summary: text(500),
  categoryId: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .nullish(),
  urgency: z.enum(['low', 'medium', 'high', 'emergency']).default('medium'),
  detected,
});

export const voiceTurnSchema = z.object({
  reply: text(1500),
  draft: z
    .object({
      categoryId: z
        .string()
        .regex(/^[0-9a-fA-F]{24}$/)
        .nullish(),
      addressId: z
        .string()
        .regex(/^[0-9a-fA-F]{24}$/)
        .nullish(),
      description: z.string().trim().max(2000).nullish(),
      preferredSchedule: z.string().trim().max(200).nullish(),
      budgetPaisa: z.number().int().min(0).max(1_000_000_000).nullish(),
    })
    .default({}),
});

// Models sometimes wrap JSON in a code fence or add a sentence around it. Take the outermost {...} only.
export function parseModelJson(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI response did not contain JSON');
  return JSON.parse(raw.slice(start, end + 1));
}
