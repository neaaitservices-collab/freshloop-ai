import { prisma } from '@/lib/db/prisma';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
function deliveryMatchesScope(
  storeId: string | null | undefined,
  scope: OperationalStoreScope
): boolean {
  if (!scope.multiStore) return true;
  if (storeId == null) return scope.isDefaultStore;
  return storeId === scope.storeId;
}

export async function adminInvoiceDocumentInOperationalStore(
  documentId: string,
  lineIds: readonly string[],
  scope: OperationalStoreScope
): Promise<boolean> {
  if (!scope.multiStore) return true;
  if (lineIds.length === 0) return scope.isDefaultStore;

  const deliveries = await prisma.receivingDelivery.findMany({
    where: { id: { in: [...lineIds] } },
    select: { id: true, storeId: true },
  });
  const byId = new Map(deliveries.map((d) => [d.id, d.storeId]));
  let sawDelivery = false;
  for (const lineId of lineIds) {
    if (!byId.has(lineId)) {
      if (scope.isDefaultStore) return true;
      continue;
    }
    sawDelivery = true;
    if (deliveryMatchesScope(byId.get(lineId), scope)) return true;
  }
  if (!sawDelivery) return scope.isDefaultStore;
  return false;
}