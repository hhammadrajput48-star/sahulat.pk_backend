import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { anthropicProvider } from './anthropic.provider.js';
import { geminiProvider } from './gemini.provider.js';
import { mockProvider } from './mock.provider.js';

// Adapter contract: generateDecorations({ image:{buffer,mimeType}, eventType, budgetPaisa, preferences })
//   -> { suggestions, usage }; voiceTurn({ messages, context }) -> { reply, draft, usage }.
// Feature code only talks to this; a different AI vendor is one more file here.
const providers = {
  anthropic: anthropicProvider,
  gemini: geminiProvider,
  mock: mockProvider,
};

export function getAiProvider() {
  const provider = env.aiProvider ? providers[env.aiProvider] : undefined;
  if (!provider) {
    throw AppError.serviceUnavailable('AI features are not configured', {
      code: 'AI_NOT_CONFIGURED',
    });
  }
  return provider;
}
