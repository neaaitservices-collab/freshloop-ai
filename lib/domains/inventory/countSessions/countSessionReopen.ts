import { CountSessionStatus, InventoryLocation } from '@prisma/client';
import { effectiveScopeDepartment } from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import { prisma } from '@/lib/db/prisma';
import { countStoreIdForRequest, getCountStoreScope } from '@/lib/domains/stores/countStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';

function toSummary(row: {
  id: string;
  storeId: string;
  scopeLocation: InventoryLocation | null;
  scopeDepartment: string | null;
  scopeDepartmentCode?: string | null;
  status: CountSessionStatus;
  startedBy: string;
  submittedBy: string | null;
  approvedBy: string | null;
  startedAt: Date;
  submittedAt: Date | null;
  approvedAt: Date | null;
  assignedStaffIds?: string[];
  _count: { lines: number };
}): CountSessionSummary {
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
    assignedStaffIds: row.assignedStaffIds ?? [],
  };
}

export async function reopenCountSession(input: {
  sessionId: string;
  actorId: string;
}): Promise<CountSessionSummary> {
  void input.actorId;
  const storeId = await countStoreIdForRequest();
  const scope = await getCountStoreScope();
  return prisma.$transaction(async (tx) => {
    const session = await tx.countSession.findUnique({
      where: { id: input.sessionId },
      select: { id: true, storeId: true, status: true },
    });
    if (!session) {
      throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
    }
    if (session.storeId !== storeId) {
      if (scope.multiStore) {
        throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
      }
      throw new InventoryLedgerError('That count session is outside this store.', 'STORE_SCOPE', 403);
    }
    if (session.status !== 'SUBMITTED') {
      throw new InventoryLedgerError(
        'Only submitted counts can be sent back for recount.',
        'COUNT_STATUS',
        409
      );
    }
    const updated = await tx.countSession.updateMany({
      where: { id: session.id, storeId, status: 'SUBMITTED' },
      data: { status: 'DRAFT', submittedBy: null, submittedAt: null },
    });
    if (updated.count !== 1) {
      throw new InventoryLedgerError(
        'Only submitted counts can be sent back for recount.',
        'COUNT_STATUS',
        409
      );
    }
    const row = await tx.countSession.findUniqueOrThrow({
      where: { id: session.id },
      include: { _count: { select: { lines: true } } },
    });
    return toSummary(row);
  });
}