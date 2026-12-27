import { hasAnyRole, type RoleSubject } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';

const SHARED_CATALOG_EDITOR_ROLES: RoleName[] = ['ADMIN', 'INVENTORY_MANAGER'];

/** Shared catalog: product metadata, pack, cost, price, par, merge, units, suppliers. */
export function canEditSharedCatalog(role: RoleName | null | undefined): boolean {
  if (!role) return false;
  return role === 'ADMIN' || role === 'INVENTORY_MANAGER';
}

export function canEditSharedCatalogSubject(subject: RoleSubject | null | undefined): boolean {
  if (!subject) return false;
  return hasAnyRole(subject, SHARED_CATALOG_EDITOR_ROLES);
}

/** All-stores condensed inventory (not store-scoped operational stock). */
export function canViewAllStoresInventorySubject(subject: RoleSubject | null | undefined): boolean {
  return canEditSharedCatalogSubject(subject);
}