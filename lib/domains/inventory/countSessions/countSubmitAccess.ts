import type { CountSessionStatus } from '@prisma/client';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';

export function canSubmitCountSession(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  status: CountSessionStatus | null | undefined;
  assignedToMe?: boolean;
}): boolean {
  if (input.status !== 'DRAFT') return false;
  if (
    canManageInventory(input.role) ||
    hasAnyRole({ role: input.role, extraRoles: input.extraRoles }, [
      'ADMIN',
      'STORE_MANAGER',
      'INVENTORY_MANAGER',
    ])
  ) {
    return true;
  }
  return Boolean(input.assignedToMe);
}

/** Mirrors `canAccessCountSession` in countSessionAssignment (not imported — that module pulls Prisma into client bundles). */
export function canActorSubmitCountSession(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  actorId: string;
  assignedStaffIds: readonly string[];
}): boolean {
  if (
    canManageInventory(input.role) ||
    hasAnyRole({ role: input.role, extraRoles: input.extraRoles }, [
      'ADMIN',
      'STORE_MANAGER',
      'INVENTORY_MANAGER',
    ])
  ) {
    return true;
  }
  return input.assignedStaffIds.includes(input.actorId);
}