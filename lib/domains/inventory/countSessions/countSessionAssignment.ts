import type { InventoryLocation } from '@prisma/client';
import { effectiveScopeDepartment } from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import { prisma } from '@/lib/db/prisma';
import {
  assertCountAssigneesInStore,
  assertCountSessionInStore,
  countStoreIdForRequest,
  getCountStoreScope,
} from '@/lib/domains/stores/countStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';

function viewerCanManageInventory(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
}): boolean {
  return (
    canManageInventory(input.role) ||
    hasAnyRole({ role: input.role, extraRoles: input.extraRoles }, [
      'ADMIN',
      'STORE_MANAGER',
      'INVENTORY_MANAGER',
    ])
  );
}
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';

export const ASSIGNABLE_COUNT_ROLES = ['RECEIVING_CLERK', 'FLOOR_STAFF'] as const;

export type AssignableCountRole = (typeof ASSIGNABLE_COUNT_ROLES)[number];

export function normalizeAssignedStaffIds(ids?: readonly string[]): string[] {
  if (!ids?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export async function validateAssignedStaffIds(ids?: readonly string[]): Promise<string[]> {
  const normalized = normalizeAssignedStaffIds(ids);
  if (normalized.length > 50) {
    throw new InventoryLedgerError(
      'One or more selected employees cannot be assigned to a count.',
      'COUNT_ASSIGNEE_INVALID',
      400
    );
  }
  if (normalized.length === 0) return [];

  const scope = await getCountStoreScope();

  const rows = await prisma.user.findMany({
    where: { id: { in: normalized } },
    select: { id: true, role: true, deactivatedAt: true, storeId: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of normalized) {
    const row = byId.get(id);
    if (
      !row ||
      row.deactivatedAt !== null ||
      !(ASSIGNABLE_COUNT_ROLES as readonly string[]).includes(row.role)
    ) {
      throw new InventoryLedgerError(
        'One or more selected employees cannot be assigned to a count.',
        'COUNT_ASSIGNEE_INVALID',
        400
      );
    }
  }
  await assertCountAssigneesInStore(normalized, scope);
  return normalized;
}

export function canAccessCountSession(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  actorId: string;
  assignedStaffIds: readonly string[];
}): boolean {
  if (viewerCanManageInventory(input)) return true;
  return input.assignedStaffIds.includes(input.actorId);
}

export function assertCountSessionAccess(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  actorId: string;
  assignedStaffIds: readonly string[];
}): void {
  if (canAccessCountSession(input)) return;
  throw new InventoryLedgerError(
    'You are not assigned to this count.',
    'COUNT_NOT_ASSIGNED',
    403
  );
}

export async function assertCountSessionAccessById(input: {
  sessionId: string;
  actorId: string;
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
}): Promise<void> {
  const row = await prisma.countSession.findUnique({
    where: { id: input.sessionId },
    select: { assignedStaffIds: true, storeId: true },
  });
  if (!row) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  const scope = await getCountStoreScope();
  assertCountSessionInStore(row.storeId, scope);
  if (viewerCanManageInventory(input)) return;
  assertCountSessionAccess({
    role: input.role,
    extraRoles: input.extraRoles,
    actorId: input.actorId,
    assignedStaffIds: row.assignedStaffIds,
  });
}

export function summaryForViewer(
  summary: CountSessionSummary,
  viewer: { actorId: string; role: RoleName; extraRoles?: readonly RoleName[] | null }
): CountSessionSummary {
  if (viewerCanManageInventory(viewer)) return summary;
  const { assignedStaffIds, ...rest } = summary;
  void assignedStaffIds;
  return {
    ...rest,
    assignedToMe: summary.assignedStaffIds?.includes(viewer.actorId) ?? false,
  };
}

export async function assignCountSessionStaff(input: {
  sessionId: string;
  assignedStaffIds?: readonly string[];
}): Promise<CountSessionSummary> {
  const validated = await validateAssignedStaffIds(input.assignedStaffIds);
  const storeId = await countStoreIdForRequest();
  const existing = await prisma.countSession.findUnique({
    where: { id: input.sessionId },
    include: { _count: { select: { lines: true } } },
  });
  if (!existing || existing.storeId !== storeId) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  if (existing.status !== 'DRAFT') {
    throw new InventoryLedgerError(
      'This count is closed for data entry.',
      'COUNT_SESSION_CLOSED',
      409
    );
  }
  const row = await prisma.countSession.update({
    where: { id: input.sessionId },
    data: { assignedStaffIds: validated },
    include: { _count: { select: { lines: true } } },
  });
  return {
    id: row.id,
    storeId: row.storeId,
    scopeLocation: row.scopeLocation,
    scopeDepartment: effectiveScopeDepartment(row),
    status: row.status,
    startedBy: row.startedBy,
    submittedBy: row.submittedBy,
    approvedBy: row.approvedBy,
    startedAt: row.startedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    lineCount: row._count.lines,
    assignedStaffIds: row.assignedStaffIds,
  };
}

export type AssignedDraftSession = {
  id: string;
  scopeDepartment: string | null;
  scopeLocation: InventoryLocation | null;
  startedAt: string;
  lineCount: number;
};

export async function listAssignedDraftSessions(input: {
  actorId: string;
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
}): Promise<AssignedDraftSession[]> {
  const storeId = await countStoreIdForRequest();
  const where = viewerCanManageInventory(input)
    ? { storeId, status: 'DRAFT' as const }
  : {
      storeId,
      status: 'DRAFT' as const,
      assignedStaffIds: { has: input.actorId },
    };

  const rows = await prisma.countSession.findMany({
    where,
    orderBy: { startedAt: 'desc' },
    take: 20,
    select: {
      id: true,
      scopeDepartment: true,
      scopeDepartmentCode: true,
      scopeLocation: true,
      startedAt: true,
      _count: { select: { lines: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    scopeDepartment: effectiveScopeDepartment(row),
    scopeLocation: row.scopeLocation,
    startedAt: row.startedAt.toISOString(),
    lineCount: row._count.lines,
  }));
}