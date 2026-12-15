export function presentWallet(wallet) {
  const j = wallet.toJSON();
  return {
    balancePaisa: j.balancePaisa,
    pendingPaisa: j.pendingPaisa,
    totalEarnedPaisa: j.totalEarnedPaisa,
    totalWithdrawnPaisa: j.totalWithdrawnPaisa,
    currency: j.currency,
    status: j.status,
  };
}

export function presentEntry(entry) {
  const j = entry.toJSON();
  return {
    id: j.id,
    type: j.type,
    direction: j.direction,
    bucket: j.bucket,
    amountPaisa: j.amountPaisa,
    balanceAfterPaisa: j.balanceAfterPaisa,
    reference: j.reference,
    description: j.description,
    createdAt: j.createdAt,
  };
}
