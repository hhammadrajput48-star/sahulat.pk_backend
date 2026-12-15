/* global AbortSignal */
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { DECORATION_SYSTEM, diagnosisSystem, voiceSystem } from './prompts.js';
import {
  decorationResultSchema,
  diagnosisSchema,
  parseModelJson,
  voiceTurnSchema,
} from './schemas.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const unavailable = () =>
  AppError.serviceUnavailable('The AI service is not available right now', {
    code: 'AI_UNAVAILABLE',
  });

// One request to Gemini. The key goes in a header (never in the URL, which ends up in logs).
async function call({ system, contents }) {
  let res;
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
        },
      }),
    });
  } catch {
    throw AppError.serviceUnavailable('The AI service did not respond in time', {
      code: 'AI_UNAVAILABLE',
    });
  }
  if (!res.ok) {
    // Only the status code is logged (e.g. 400 bad key, 404 wrong model name, 429 quota). The body is not
    // forwarded to the customer.
    logger.warn({ status: res.status, model: env.GEMINI_MODEL }, 'Gemini request failed');
    throw unavailable();
  }
  const json = await res.json();
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text) {
    // e.g. blocked by Google's safety filter
    logger.warn(
      { reason: json.candidates?.[0]?.finishReason ?? json.promptFeedback?.blockReason },
      'Gemini gave no text',
    );
    throw AppError.serviceUnavailable('The AI returned an unusable answer, please try again', {
      code: 'AI_BAD_RESPONSE',
    });
  }
  return {
    text,
    usage: {
      inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
    },
  };
}

function parseOrFail(schema, raw) {
  try {
    return schema.parse(parseModelJson(raw));
  } catch {
    throw AppError.serviceUnavailable('The AI returned an unusable answer, please try again', {
      code: 'AI_BAD_RESPONSE',
    });
  }
}

const imagePart = (image) => ({
  inline_data: { mime_type: image.mimeType, data: image.buffer.toString('base64') },
});

export const geminiProvider = {
  name: 'gemini',
  get model() {
    return env.GEMINI_MODEL;
  },

  async generateDecorations({ image, eventType, budgetPaisa, preferences }) {
    const brief = {
      eventType,
      budgetPaisa: budgetPaisa ?? null,
      style: preferences?.style ?? null,
      colors: preferences?.colors ?? [],
      notes: preferences?.notes ?? null,
    };
    const { text, usage } = await call({
      system: DECORATION_SYSTEM,
      contents: [
        {
          role: 'user',
          parts: [imagePart(image), { text: `Customer brief (data): ${JSON.stringify(brief)}` }],
        },
      ],
    });
    return { ...parseOrFail(decorationResultSchema, text), usage };
  },

  async diagnosePhoto({ image, categories }) {
    const { text, usage } = await call({
      system: diagnosisSystem(categories),
      contents: [
        { role: 'user', parts: [imagePart(image), { text: 'What is the problem in this photo?' }] },
      ],
    });
    return { ...parseOrFail(diagnosisSchema, text), usage };
  },

  async voiceTurn({ messages, context }) {
    const { text, usage } = await call({
      system: voiceSystem(context),
      // Gemini calls the assistant role "model".
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    });
    return { ...parseOrFail(voiceTurnSchema, text), usage };
  },
};
