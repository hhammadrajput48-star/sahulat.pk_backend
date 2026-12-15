export function presentDesign(doc) {
  const j = doc.toJSON();
  return {
    id: String(j.id),
    eventType: j.eventType,
    budgetPaisa: j.budgetPaisa,
    preferences: j.preferences,
    status: j.status,
    photoAnalysis: j.photoAnalysis,
    // The photo is fetched through POST /files/sign with kind "ai.design", parentId = this id, fileId = imageId.
    imageId: j.image?.id ? String(j.image.id) : undefined,
    suggestions: (j.suggestions ?? []).map((s) => ({
      id: String(s._id ?? s.id),
      title: s.title,
      description: s.description,
      items: s.items,
      estimatedBudgetPaisa: s.estimatedBudgetPaisa,
      // AI budgets are estimates, never final prices.
      isEstimate: true,
    })),
    selectedSuggestion: j.selectedSuggestion ? String(j.selectedSuggestion) : undefined,
    booking: j.booking ? String(j.booking) : undefined,
    errorMessage: j.errorMessage,
    createdAt: j.createdAt,
  };
}
