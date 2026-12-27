import { hasAnyRole, type RoleSubject } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';

const BATCH_START_CONFIRM_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'DELI_CHEF',
  'PRODUCTION_STAFF',
];

const BATCH_POST_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'DELI_CHEF',
];

const BATCH_CANCEL_UNPOSTED_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'DELI_CHEF',
];

const BATCH_VOID_POSTED_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
];

export function canStartOrConfirmProductionBatch(subject: RoleSubject | null | undefined): boolean {
  if (!subject) return false;
  return hasAnyRole(subject, BATCH_START_CONFIRM_ROLES);
}

export function canPostProductionBatchSubject(subject: RoleSubject | null | undefined): boolean {
  if (!subject) return false;
  return hasAnyRole(subject, BATCH_POST_ROLES);
}

export function canCancelUnpostedProductionBatchSubject(
  subject: RoleSubject | null | undefined
): boolean {
  if (!subject) return false;
  return hasAnyRole(subject, BATCH_CANCEL_UNPOSTED_ROLES);
}

export function canVoidPostedProductionBatchSubject(
  subject: RoleSubject | null | undefined
): boolean {
  if (!subject) return false;
  return hasAnyRole(subject, BATCH_VOID_POSTED_ROLES);
}