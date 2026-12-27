import 'server-only';

import { hasAnyRole, staffHoldsInventoryManager, type RoleSubject } from '@/lib/auth/effectiveRoles';
import { prisma } from '@/lib/db/prisma';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { adminInvoiceDocumentInOperationalStore } from '@/lib/domains/receiving/adminInvoiceStoreScope';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';

export type InvoiceHistoryScope =
  | { mode: 'all_stores' }
  | { mode: 'assigned_store'; storeId: string }
  | { mode: 'operational_store' };

/** Pure scope resolution for saved invoice history reads. */
export function resolveInvoiceHistoryScope(input: {
  actor: RoleSubject;
  staffStoreId: string | null;
}): InvoiceHistoryScope {
  if (staffHoldsInventoryManager(input.actor) && input.staffStoreId === null) {
    return { mode: 'all_stores' };
  }
  if (
    staffHoldsInventoryManager(input.actor) &&
    !hasAnyRole(input.actor, ['ADMIN', 'STORE_MANAGER']) &&
    input.staffStoreId !== null
  ) {
    return { mode: 'assigned_store', storeId: input.staffStoreId };
  }
  return { mode: 'operational_store' };
}

/** document.storeId → delivery.storeId → default store (see allStoresInvoiceList.ts). */
export function resolveInvoiceDocumentStoreId(
  documentStoreId: string | null | undefined,
  lineIds: readonly string[],
  deliveryStoreByLineId: ReadonlyMap<string, string | null>,
  defaultStoreId: string
): string {
  if (documentStoreId) return documentStoreId;
  const fromDeliveries = new Set<string>();
  for (const lineId of lineIds) {
    const storeId = deliveryStoreByLineId.get(lineId);
    if (storeId) fromDeliveries.add(storeId);
  }
  if (fromDeliveries.size === 1) return [...fromDeliveries][0]!;
  return defaultStoreId;
}

async function deliveryStoreMapForLineIds(
  lineIds: readonly string[]
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (lineIds.length === 0) return map;
  const deliveries = await prisma.receivingDelivery.findMany({
    where: { id: { in: [...lineIds] } },
    select: { id: true, storeId: true },
  });
  for (const row of deliveries) {
    map.set(row.id, row.storeId);
  }
  return map;
}

async function invoiceMatchesAssignedStore(
  documentStoreId: string | null | undefined,
  lineIds: readonly string[],
  assignedStoreId: string
): Promise<boolean> {
  const deliveryMap = await deliveryStoreMapForLineIds(lineIds);
  const defaultStoreId = await getDefaultStoreId(prisma);
  if (!defaultStoreId) {
    if (documentStoreId) {
      return documentStoreId === assignedStoreId;
    }
    const fromDeliveries = new Set<string>();
    for (const lineId of lineIds) {
      const storeId = deliveryMap.get(lineId);
      if (storeId) fromDeliveries.add(storeId);
    }
    if (fromDeliveries.size === 1) {
      return [...fromDeliveries][0] === assignedStoreId;
    }
    return false;
  }
  const resolvedId = resolveInvoiceDocumentStoreId(
    documentStoreId,
    lineIds,
    deliveryMap,
    defaultStoreId
  );
  return resolvedId === assignedStoreId;
}

export async function adminInvoiceDocumentAllowedForHistoryScope(
  documentId: string,
  lineIds: readonly string[],
  scope: InvoiceHistoryScope,
  operationalScope?: OperationalStoreScope
): Promise<boolean> {
  if (scope.mode === 'all_stores') return true;
  if (scope.mode === 'assigned_store') {
    const document = await prisma.supplierInvoiceDocument.findUnique({
      where: { id: documentId },
      select: { storeId: true },
    });
    if (!document) return false;
    return invoiceMatchesAssignedStore(document.storeId, lineIds, scope.storeId);
  }
  if (!operationalScope) return true;
  return adminInvoiceDocumentInOperationalStore(documentId, lineIds, operationalScope);
}

export async function resolveAdminInvoiceStoreLabel(input: {
  documentStoreId?: string | null;
  lineIds: readonly string[];
}): Promise<{ storeId: string | null; storeName: string | null }> {
  const fallbackDefault =
    (await getDefaultStoreId(prisma)) ?? '__default__';
  const deliveryMap = await deliveryStoreMapForLineIds(input.lineIds);
  const resolvedId = resolveInvoiceDocumentStoreId(
    input.documentStoreId,
    input.lineIds,
    deliveryMap,
    fallbackDefault
  );
  const store = await prisma.store.findUnique({
    where: { id: resolvedId },
    select: { id: true, name: true },
  });
  return {
    storeId: store?.id ?? resolvedId,
    storeName: store?.name ?? null,
  };
}