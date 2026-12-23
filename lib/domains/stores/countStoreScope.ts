import { prisma } from '@/lib/db/prisma';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';

/** Count workflows use the operational store in multi-store mode; otherwise the legacy caller store. */
export async function countStoreIdForRequest(): Promise<string> {
  const scope = await getOperationalStoreForRequest();
  if (!scope.multiStore) {
    return callerStoreId(prisma);
  }
  return scope.storeId;
}

export async function getCountStoreScope(): Promise<OperationalStoreScope> {
  return getOperationalStoreForRequest();
}

export function assertCountSessionInStore(
  sessionStoreId: string,
  scope: OperationalStoreScope
): void {
  if (!scope.multiStore) return;
  if (sessionStoreId === scope.storeId) return;
  throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
}

export function assertCountRequestInStore(
  requestStoreId: string,
  scope: OperationalStoreScope
): void {
  if (!scope.multiStore) return;
  if (requestStoreId === scope.storeId) return;
  throw new InventoryLedgerError('Count request not found.', 'COUNT_REQUEST_NOT_FOUND', 404);
}

function staffEffectiveStoreId(staffStoreId: string | null, defaultStoreId: string): string {
  const trimmed = staffStoreId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : defaultStoreId;
}

/** Multi-store only: assignees must belong to the count store (ADMIN exempt; null staff store = default). */
export async function assertCountAssigneesInStore(
  staffIds: readonly string[],
  scope: OperationalStoreScope
): Promise<void> {
  if (!scope.multiStore || staffIds.length === 0) return;

  const rows = await prisma.user.findMany({
    where: { id: { in: [...staffIds] } },
    select: { id: true, role: true, storeId: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const id of staffIds) {
    const row = byId.get(id);
    if (!row || row.role === 'ADMIN') continue;
    const effective = staffEffectiveStoreId(row.storeId, scope.defaultStoreId);
    if (effective !== scope.storeId) {
      throw new InventoryLedgerError(
        'One or more selected employees cannot be assigned to a count.',
        'COUNT_ASSIGNEE_INVALID',
        400
      );
    }
  }
}