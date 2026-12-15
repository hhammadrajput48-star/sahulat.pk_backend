const firstName = (user) => String(user?.fullName ?? 'Customer').split(' ')[0];

// view: "public" (anyone logged in, about a worker), "owner" (the customer/worker involved), "admin".
export function presentReview(doc, view = 'public') {
  const j = doc.toJSON();
  const base = {
    id: String(j.id),
    rating: j.rating,
    comment: j.comment,
    workerReply: j.workerReply?.message
      ? { message: j.workerReply.message, at: j.workerReply.at }
      : undefined,
    // Only the first name of the reviewer is shown to other people.
    reviewer: firstName(doc.customer),
    createdAt: j.createdAt,
  };
  if (view === 'public') return base;
  const owner = { ...base, booking: String(j.booking?._id ?? j.booking), status: j.status };
  if (view === 'owner') return owner;
  return {
    ...owner,
    customer: String(doc.customer?._id ?? j.customer),
    worker: String(doc.worker?._id ?? j.worker),
    moderation: j.moderation,
  };
}
