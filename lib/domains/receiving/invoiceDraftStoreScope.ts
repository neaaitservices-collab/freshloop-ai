import { prisma } from '@/lib/db/prisma';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export async function draftStoreIdForWrite(): Promise<string | null> {
  const id = await storeIdForWrite();
  if (id) return id;
  const scope = await getOperationalStoreForRequest();
  return scope.defaultStoreId || null;
}

export function draftStoreWhere(
  scope: OperationalStoreScope | undefined
): ReturnType<typeof operationalStoreWhere> {
  return operationalStoreWhere(scope);
}

export function draftVisibleInOperationalStore(
  draftStoreId: string | null | undefined,
  scope: OperationalStoreScope
): boolean {
  if (!scope.multiStore) return true;
  const filter = operationalStoreWhere(scope);
  if (!filter) return true;
  if ('storeId' in filter && !('OR' in filter)) {
    return draftStoreId === filter.storeId;
  }
  if ('OR' in filter) {
    return draftStoreId === scope.storeId || draftStoreId == null;
  }
  return false;
}

export async function loadOperationalDraftScope(): Promise<OperationalStoreScope> {
  return getOperationalStoreForRequest();
}

export async function findDraftVisibleToOperationalStore(
  draftId: string
): Promise<{ id: string; storeId: string | null } | null> {
  const scope = await loadOperationalDraftScope();
  const row = await prisma.invoiceOcrDraft.findUnique({
    where: { id: draftId },
    select: { id: true, storeId: true },
  });
  if (!row || !draftVisibleInOperationalStore(row.storeId, scope)) return null;
  return row;
}