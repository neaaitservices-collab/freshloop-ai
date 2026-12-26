import {
  canVisit,
  isRoleName,
  ROLES,
  type RoleName,
} from '@/lib/utils/roles';

export type RoleSubject = {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
};

function isKnownRole(value: unknown): value is RoleName {
  return typeof value === 'string' && isRoleName(value);
}

/** Extra roles only. Drops ADMIN, the primary role, unknowns, and duplicates. Stable ROLES order. */
export function sanitizeExtraRoles(primaryRole: RoleName, extraRoles: unknown): RoleName[] {
  if (!Array.isArray(extraRoles)) return [];
  const seen = new Set<RoleName>();
  for (const value of extraRoles) {
    if (!isKnownRole(value)) continue;
    if (value === 'ADMIN') continue;
    if (value === primaryRole) continue;
    seen.add(value);
  }
  return ROLES.filter((role) => seen.has(role));
}

/** Primary role first, then sanitized extra roles. Unknown primary is returned alone. */
export function getEffectiveRoles(user: RoleSubject): RoleName[] {
  if (!isKnownRole(user.role)) return [];
  return [user.role, ...sanitizeExtraRoles(user.role, user.extraRoles ?? [])];
}

export function hasRole(user: RoleSubject, role: RoleName): boolean {
  return getEffectiveRoles(user).includes(role);
}

export function hasAnyRole(user: RoleSubject, roles: readonly RoleName[]): boolean {
  const effective = getEffectiveRoles(user);
  return roles.some((role) => effective.includes(role));
}

export function canHoldAllStores(user: RoleSubject): boolean {
  return hasRole(user, 'ADMIN') || hasRole(user, 'INVENTORY_MANAGER');
}

export function canVisitWithEffectiveRoles(user: RoleSubject, pathname: string): boolean {
  return getEffectiveRoles(user).some((role) => canVisit(role, pathname));
}

export function staffHoldsInventoryManager(user: RoleSubject): boolean {
  return hasRole(user, 'INVENTORY_MANAGER');
}

export function extraRolesIncludeInventoryManager(
  extraRoles: readonly RoleName[] | null | undefined
): boolean {
  return (extraRoles ?? []).includes('INVENTORY_MANAGER');
}
