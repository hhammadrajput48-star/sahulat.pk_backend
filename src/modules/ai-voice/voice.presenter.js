export function presentConversation(doc, { transcript = false } = {}) {
  const j = doc.toJSON();
  const draft = j.bookingDraft ?? {};
  return {
    id: String(j.id),
    channel: j.channel,
    status: j.status,
    draft: {
      categoryId: draft.category ? String(draft.category) : undefined,
      addressId: draft.address ? String(draft.address) : undefined,
      description: draft.description,
      preferredSchedule: draft.preferredSchedule,
      budgetPaisa: draft.budgetPaisa,
    },
    booking: j.booking ? String(j.booking) : undefined,
    confirmedAt: j.draftConfirmedAt,
    createdAt: j.createdAt,
    ...(transcript
      ? {
          messages: (doc.messages ?? []).map((m) => ({
            role: m.role,
            content: m.content,
            at: m.at,
          })),
        }
      : {}),
  };
}
