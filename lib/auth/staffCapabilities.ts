import type { RoleSubject } from '@/lib/auth/effectiveRoles';
import {
  canCancelUnpostedProductionBatchSubject,
  canPostProductionBatchSubject,
  canStartOrConfirmProductionBatch,
  canVoidPostedProductionBatchSubject,
} from '@/lib/auth/productionBatchAccess';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';
import { isAdmin } from '@/lib/utils/roles';

function subjectFrom(
  role: RoleName | null | undefined,
  extra?: RoleSubject | null
): RoleSubject | null {
  if (extra) return extra;
  if (!role) return null;
  return { role, extraRoles: [] };
}

/** Platform admin — store settings, pull sensitivity, physical stock overrides. */
export function canAdminPlatform(role: RoleName | null | undefined): boolean {
  return role != null && isAdmin(role);
}

/** Department reference list — admin and store manager. Other roles have no access. */
export function canViewDepartments(role: RoleName | null | undefined): boolean {
  return role === 'ADMIN' || role === 'STORE_MANAGER';
}

/** Add, rename, and activate departments. Store managers are read-only. */
export function canEditDepartments(role: RoleName | null | undefined): boolean {
  return role === 'ADMIN';
}

/** Manager or admin — staff roster, wages, invoice approval. */
export function canManageStaff(role: RoleName | null | undefined): boolean {
  if (!role) return false;
  return role === 'ADMIN' || role === 'STORE_MANAGER';
}

/** Admin-only ledger stock / MAC override (not store managers). */
export function canOverrideInventoryStock(role: RoleName | null | undefined): boolean {
  return canAdminPlatform(role);
}

/** Edit BOM definitions (create recipe, change ingredients/yield). */
export function canEditProductionBom(
  role: RoleName | null | undefined,
  subject?: RoleSubject | null
): boolean {
  const resolved = subjectFrom(role, subject);
  return resolved != null && hasAnyRole(resolved, ['ADMIN', 'STORE_MANAGER', 'DELI_CHEF']);
}

/**
 * Set bundles list + bundle calculator — **owner (ADMIN)** and **STORE_MANAGER** only.
 * Calculator only; no POS write.
 */
export function canManageBundleDeals(role: RoleName | null | undefined): boolean {
  return canManageStaff(role);
}

export const BUNDLE_DEALS_ROLE_HINT =
  'Only the owner or a store manager can use set bundles and the bundle calculator.';

/** Read saved bundle promos (signage reference) — any signed-in staff. */
export function canViewSetBundlePromos(role: RoleName | null | undefined): boolean {
  return role != null;
}

/** Start or confirm a production batch (floor execution). */
export function canExecuteProductionBatch(
  role: RoleName | null | undefined,
  subject?: RoleSubject | null
): boolean {
  return canStartOrConfirmProductionBatch(subjectFrom(role, subject));
}

/** Post a confirmed batch to the inventory ledger. */
export function canPostProductionBatch(
  role: RoleName | null | undefined,
  subject?: RoleSubject | null
): boolean {
  return canPostProductionBatchSubject(subjectFrom(role, subject));
}

export function canCancelUnpostedProductionBatch(
  role: RoleName | null | undefined,
  subject?: RoleSubject | null
): boolean {
  return canCancelUnpostedProductionBatchSubject(subjectFrom(role, subject));
}

export function canVoidPostedProductionBatch(
  role: RoleName | null | undefined,
  subject?: RoleSubject | null
): boolean {
  return canVoidPostedProductionBatchSubject(subjectFrom(role, subject));
}

/** Remove staff accounts (destructive). */
export function canRemoveStaff(role: RoleName | null | undefined): boolean {
  return canAdminPlatform(role);
}