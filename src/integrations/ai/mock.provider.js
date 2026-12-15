// Fake provider for development and tests only (refused in production). It makes no network calls and gives
// predictable answers, so the whole flow can be tried without an API key.
export const mockProvider = {
  name: 'mock',
  model: 'mock-1',

  async generateDecorations({ eventType, budgetPaisa }) {
    const base = budgetPaisa ?? 5_000_000;
    return {
      photoCheck: {
        suitable: true,
        description: 'A living room with plain walls.',
        detected: ['wall', 'sofa'],
      },
      suggestions: [
        {
          title: `Classic ${eventType} setup`,
          description: 'Balloons, fairy lights and a simple backdrop along the main wall.',
          items: ['Balloon arch', 'Fairy lights', 'Backdrop'],
          estimatedBudgetPaisa: Math.floor(base * 0.6),
        },
        {
          title: `Premium ${eventType} setup`,
          description: 'Flower walls, table centrepieces and warm lighting across the room.',
          items: ['Flower wall', 'Centrepieces', 'Warm lighting'],
          estimatedBudgetPaisa: Math.floor(base * 0.9),
        },
      ],
      usage: { inputTokens: 100, outputTokens: 80 },
    };
  },

  // Treats the photo as usable unless the file is tiny (so tests can exercise both outcomes).
  async diagnosePhoto({ image, categories }) {
    if (image.buffer.length < 200) {
      return {
        suitable: false,
        summary: 'The photo does not show a home problem.',
        urgency: 'low',
        detected: [],
        usage: { inputTokens: 40, outputTokens: 10 },
      };
    }
    return {
      suitable: true,
      summary: 'Water is leaking from a pipe under the sink.',
      categoryId: categories[0]?.id ?? null,
      urgency: 'high',
      detected: ['pipe', 'water'],
      usage: { inputTokens: 60, outputTokens: 25 },
    };
  },

  // Walks through the draft: category -> address -> description -> schedule, using the first available ids.
  async voiceTurn({ messages, context }) {
    const draft = { ...context.draft };
    const last = messages[messages.length - 1]?.content ?? '';
    if (!draft.categoryId && context.categories[0]) draft.categoryId = context.categories[0].id;
    if (!draft.addressId && context.addresses[0]) draft.addressId = context.addresses[0].id;
    if (!draft.description) draft.description = String(last).slice(0, 500);
    else if (!draft.preferredSchedule) draft.preferredSchedule = String(last).slice(0, 100);
    const done =
      draft.categoryId && draft.addressId && draft.description && draft.preferredSchedule;
    return {
      reply: done
        ? 'Sab details mil gayi hain. Summary dekh kar confirm ka button dabayen.'
        : 'Aap kab chahte hain ke kaam ho?',
      draft,
      usage: { inputTokens: 50, outputTokens: 30 },
    };
  },
};
