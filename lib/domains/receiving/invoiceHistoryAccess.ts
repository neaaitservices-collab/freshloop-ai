import 'server-only';

import type { RoleSubject } from '@/lib/auth/effectiveRoles';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { adminInvoiceDocumentInOperationalStore } from '@/lib/domains/receiving/adminInvoiceStoreScope';

export type InvoiceHistoryScopeMode =
  | { kind: 'use_operational_store_scope' }
  | { kind: 'central_inventory_manager_all_stores' }
  | { kind: 'assigned_store'; storeId: string };

/** Primary INVENTORY_MANAGER with no staff store sees invoices across every store. */
export function isCentralInventoryManagerInvoiceViewer(
  actor: RoleSubject,
  staffStoreId: string | null
): boolean {
  return actor.role === 'INVENTORY_MANAGER' && staffStoreId === null;
}

export function resolveInvoiceHistoryScopeMode(
  actor: AuthSessionUser,
  staffStoreId: string | null
): InvoiceHistoryScopeMode {
  if (isCentralInventoryManagerInvoiceViewer(actor, staffStoreId)) {
    return { kind: 'central_inventory_manager_all_stores' };
  }
  if (hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER'])) {
    return { kind: 'use_operational_store_scope' };
  }
  if (staffStoreId) {
    return { kind: 'assigned_store', storeId: staffStoreId };
  }
  return { kind: 'central_inventory_manager_all_stores' };
}

export function shouldAttachInvoiceStoreLabels(mode: InvoiceHistoryScopeMode): boolean {
  return mode.kind === 'central_inventory_manager_all_stores';
}

async function deliveryStoreIdsForLineIds(lineIds: readonly string[]): Promise<(string | null)[]> {
  if (lineIds.length === 0) return [];
  const deliveries = await prisma.receivingDelivery.findMany({
    where: { id: { in: [...lineIds] } },
    select: { id: true, storeId: true },
  });
  const byId = new Map(deliveries.map((row) => [row.id, row.storeId]));
  return lineIds.map((id) => byId.get(id) ?? null);
}

async function invoiceMatchesAssignedStore(
  lineIds: readonly string[],
  storeId: string
): Promise<boolean> {
  if (lineIds.length === 0) return false;
  const storeIds = await deliveryStoreIdsForLineIds(lineIds);
  return storeIds.some((id) => id === storeId);
}

export async function adminInvoiceDocumentAllowedForHistoryScope(
  documentId: string,
  lineIds: readonly string[],
  mode: InvoiceHistoryScopeMode,
  operationalScope?: OperationalStoreScope
): Promise<boolean> {
  if (mode.kind === 'central_inventory_manager_all_stores') return true;
  if (mode.kind === 'assigned_store') {
    return invoiceMatchesAssignedStore(lineIds, mode.storeId);
  }
  if (!operationalScope) return true;
  return adminInvoiceDocumentInOperationalStore(documentId, lineIds, operationalScope);
}

export async function resolveAdminInvoiceStoreLabel(
  lineIds: readonly string[]
): Promise<{ storeId: string | null; storeName: string | null }> {
  const storeIds = await deliveryStoreIdsForLineIds(lineIds);
  const concrete = storeIds.find((id): id is string => id != null && id.trim() !== '');
  if (!concrete) {
    return { storeId: null, storeName: null };
  }
  const store = await prisma.store.findUnique({
    where: { id: concrete },
    select: { id: true, name: true },
  });
  return {
    storeId: store?.id ?? concrete,
    storeName: store?.name ?? null,
  };
}