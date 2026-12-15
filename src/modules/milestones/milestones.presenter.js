// Money fields are shown to the people in the project; the snapshot of commission only to the payee and
// the customer who paid (never anything about the payment gateway).
export function presentMilestone(milestone) {
  const j = milestone.toJSON();
  return {
    id: j.id,
    project: j.project,
    title: j.title,
    description: j.description,
    order: j.order,
    amountPaisa: j.amountPaisa,
    payee: j.payee,
    dueDate: j.dueDate,
    status: j.status,
    funded: Boolean(j.paymentOrder),
    submittedAt: j.submittedAt,
    approvedAt: j.approvedAt,
    paidAt: j.paidAt,
    rejectionReason: j.rejectionReason,
    commissionAmountPaisa: j.commissionAmountPaisa,
    workerEarningPaisa: j.workerEarningPaisa,
    createdAt: j.createdAt,
  };
}
