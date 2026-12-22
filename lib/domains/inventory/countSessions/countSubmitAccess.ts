import type { CountSessionStatus } from '@prisma/client';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';

export function canSubmitCountSession(input: {
  role: RoleName;
  status: CountSessionStatus | null | undefined;
  assignedToMe?: boolean;
}): boolean {
  if (input.status !== 'DRAFT') return false;
  if (canManageInventory(input.role)) return true;
  return Boolean(input.assignedToMe);
}

/** Mirrors `canAccessCountSession` in countSessionAssignment (not imported — that module pulls Prisma into client bundles). */
export function canActorSubmitCountSession(input: {
  role: RoleName;
  actorId: string;
  assignedStaffIds: readonly string[];
}): boolean {
  if (canManageInventory(input.role)) return true;
  return input.assignedStaffIds.includes(input.actorId);
}