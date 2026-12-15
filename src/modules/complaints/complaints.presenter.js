const files = (list) =>
  (list ?? []).map((f) => ({
    id: String(f._id ?? f.id),
    originalName: f.originalName,
    mimeType: f.mimeType,
    bytes: f.bytes,
  }));

// Storage keys never leave the server: evidence is opened through POST /files/sign with kind
// "complaint.evidence", parentId = complaint id, fileId = the evidence id.
// view "party" (the customer or the worker involved) never sees the admin's private notes.
export function presentComplaint(doc, view = 'party') {
  const j = doc.toJSON ? doc.toJSON() : doc;
  const out = {
    id: String(j.id ?? j._id),
    complaintNumber: j.complaintNumber,
    booking: String(j.booking),
    category: j.category,
    description: j.description,
    evidence: files(doc.evidence),
    status: j.status,
    workerResponse: j.workerResponse?.respondedAt
      ? {
          message: j.workerResponse.message,
          evidence: files(doc.workerResponse?.evidence),
          respondedAt: j.workerResponse.respondedAt,
        }
      : undefined,
    responseDueAt: j.responseDueAt,
    decision: j.decision?.outcome
      ? {
          outcome: j.decision.outcome,
          reason: j.decision.reason,
          actionTaken: j.decision.actionTaken,
          policyReference: j.decision.policyReference,
          decidedAt: j.decision.decidedAt,
        }
      : undefined,
    appeal: j.appeal?.status
      ? {
          message: j.appeal.message,
          filedAt: j.appeal.filedAt,
          status: j.appeal.status,
          reason: j.appeal.reason,
          decidedAt: j.appeal.decidedAt,
        }
      : undefined,
    createdAt: j.createdAt,
  };
  if (view === 'party') return out;
  return {
    ...out,
    customer: String(j.customer),
    worker: String(j.worker),
    investigation: {
      assignedAdmin: j.investigation?.assignedAdmin
        ? String(j.investigation.assignedAdmin)
        : undefined,
      startedAt: j.investigation?.startedAt,
      notes: doc.investigation?.notes,
    },
    decision: j.decision?.outcome
      ? {
          ...out.decision,
          decidedBy: String(j.decision.decidedBy),
          refund: j.decision.refund ? String(j.decision.refund) : undefined,
        }
      : undefined,
  };
}
