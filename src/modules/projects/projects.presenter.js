import { isOwner } from './projects.access.js';

const person = (u) =>
  u && typeof u === 'object' && u.fullName
    ? { id: String(u._id ?? u.id), fullName: u.fullName }
    : u;

// Participants and the customer see the same project; only the owner sees dispute details of others'
// reports in full. Private ledger/payment data is never part of a project.
export function presentProject(project, viewerId, { full = true } = {}) {
  const json = project.toJSON();
  const out = {
    id: json.id,
    customer: person(project.populated('customer') ? project.customer : json.customer),
    title: json.title,
    description: json.description,
    type: json.type,
    location: json.location,
    budgetPaisa: json.budgetPaisa,
    status: json.status,
    progressPercent: json.progressPercent,
    startDate: json.startDate,
    targetEndDate: json.targetEndDate,
    completedAt: json.completedAt,
    cancelledAt: json.cancelledAt,
    createdAt: json.createdAt,
    isOwner: isOwner(project, viewerId),
    participants: project.participants.map((p) => ({
      user: person(p.user),
      category: p.category,
      status: p.status,
      addedAt: p.addedAt,
    })),
  };
  if (full) {
    out.disputes = json.disputes;
    out.activity = (json.activity ?? []).slice(-50).reverse();
  }
  return out;
}
