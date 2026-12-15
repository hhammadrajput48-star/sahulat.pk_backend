const strip = (json, keys) => {
  for (const key of keys) delete json[key];
  return json;
};

// Customer: everything about their own request, but never the identities of workers who were only asked.
// An ETA is shown only when it is reliable.
export function presentForCustomer(request, { worker } = {}) {
  const json = strip(request.toJSON(), ['candidates', 'activeKey', 'idempotencyKey']);
  if (json.dispatch) delete json.dispatch.round;
  if (!json.eta?.isReliable) delete json.eta;
  return {
    ...json,
    candidatesNotified: request.candidates.length,
    ...(worker ? { assignedWorkerInfo: worker } : {}),
  };
}

// A worker who was asked but has not accepted: no exact address, no customer identity.
export function presentOffer(request, candidate) {
  const timeoutMs = request.dispatch.workerTimeoutSeconds * 1000;
  return {
    id: request._id,
    category: request.category,
    description: request.description,
    area: request.address.area,
    city: request.address.city,
    distanceKm: candidate.distanceKm,
    charges: request.charges,
    myResponse: candidate.response,
    expiresAt: new Date(candidate.notifiedAt.getTime() + timeoutMs),
    createdAt: request.createdAt,
  };
}

// The worker who accepted: full address so they can go there.
export function presentForAssignedWorker(request) {
  const json = strip(request.toJSON(), ['candidates', 'activeKey', 'idempotencyKey', 'dispatch']);
  if (!json.eta?.isReliable) delete json.eta;
  return json;
}

export const presentForAdmin = (request) => strip(request.toJSON(), ['idempotencyKey']);
