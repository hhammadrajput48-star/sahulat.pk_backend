import { ROLES } from '../config/constants.js';
import { ADMIN_PERMISSION } from '../config/enums.js';

// Single source of truth for "does this admin hold one of these permissions?" ("super" holds all).
export function adminHas(user, ...permissions) {
  if (user?.role !== ROLES.ADMIN) return false;
  const held = user.adminPermissions ?? [];
  return held.includes(ADMIN_PERMISSION.SUPER) || permissions.some((p) => held.includes(p));
}
