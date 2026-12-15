import { AppError } from './AppError.js';

// Verifies that `user` owns `resource` (resource[ownerField]) unless their role is in allowRoles.
// `user` must come from the verified server-side session (req.user), never from request input.
export function assertOwnership(resource, user, { ownerField = 'customer', allowRoles = [] } = {}) {
  if (!resource) throw AppError.notFound();
  if (allowRoles.includes(user.role)) return resource;

  const owner = resource[ownerField];
  const ownerId = owner?._id ?? owner;
  if (!ownerId || String(ownerId) !== String(user.id)) throw AppError.forbidden();
  return resource;
}
