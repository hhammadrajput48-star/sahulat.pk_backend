// The full account number is never returned here (it is encrypted at rest); admins read it through the
// separate, audited "destination" endpoint when they actually send the money.
export function presentPayout(payout) {
  const j = payout.toJSON();
  return {
    id: j.id,
    worker: j.worker,
    amountPaisa: j.amountPaisa,
    status: j.status,
    destination: {
      method: j.destination?.method,
      accountTitle: j.destination?.accountTitle,
      bankName: j.destination?.bankName,
      accountLast4: j.destination?.accountLast4,
    },
    rejectionReason: j.rejectionReason,
    providerReference: j.providerReference,
    reviewedAt: j.reviewedAt,
    paidAt: j.paidAt,
    createdAt: j.createdAt,
  };
}
