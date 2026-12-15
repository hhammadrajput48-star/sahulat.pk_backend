/* global AbortSignal */
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { DECORATION_SYSTEM, diagnosisSystem, voiceSystem } from './prompts.js';
import {
  decorationResultSchema,
  diagnosisSchema,
  parseModelJson,
  voiceTurnSchema,
} from './schemas.js';

const API_URL = 'https://api.anthropic.com/v1/messages';

async function call({ system, messages }) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
        max_tokens: env.AI_MAX_OUTPUT_TOKENS,
        system,
        messages,
      }),
    });
  } catch {
    throw AppError.serviceUnavailable('The AI service did not respond in time', {
      code: 'AI_UNAVAILABLE',
    });
  }
  if (!res.ok) {
    // Provider error bodies can echo request data; they are never forwarded to the client.
    throw AppError.serviceUnavailable('The AI service is not available right now', {
      code: 'AI_UNAVAILABLE',
    });
  }
  const json = await res.json();
  const textBlock = json.content?.find((b) => b.type === 'text')?.text ?? '';
  return {
    text: textBlock,
    usage: {
      inputTokens: json.usage?.input_tokens ?? 0,
      outputTokens: json.usage?.output_tokens ?? 0,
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

export const anthropicProvider = {
  name: 'anthropic',
  get model() {
    return env.AI_MODEL;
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
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: image.mimeType,
                data: image.buffer.toString('base64'),
              },
            },
            { type: 'text', text: `Customer brief (data): ${JSON.stringify(brief)}` },
          ],
        },
      ],
    });
    return { ...parseOrFail(decorationResultSchema, text), usage };
  },

  async diagnosePhoto({ image, categories }) {
    const { text, usage } = await call({
      system: diagnosisSystem(categories),
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: image.mimeType,
                data: image.buffer.toString('base64'),
              },
            },
            { type: 'text', text: 'What is the problem in this photo?' },
          ],
        },
      ],
    });
    return { ...parseOrFail(diagnosisSchema, text), usage };
  },

  async voiceTurn({ messages, context }) {
    const { text, usage } = await call({ system: voiceSystem(context), messages });
    return { ...parseOrFail(voiceTurnSchema, text), usage };
  },
};
