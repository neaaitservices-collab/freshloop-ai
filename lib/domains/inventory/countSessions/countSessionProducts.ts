import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  effectiveScopeDepartment,
  productDepartmentWhere,
} from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import { loadCountDepartmentRefs } from '@/lib/domains/inventory/countSessions/countDepartmentScopeDb';
import type { CountQueueProduct } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { productSellableBaseUnit } from '@/lib/domains/inventory/countSessions/countUnitConversion';
import {
  assertCountSessionInStore,
  getCountStoreScope,
} from '@/lib/domains/stores/countStoreScope';

async function loadSessionScopeCode(sessionId: string): Promise<string | null> {
  const session = await prisma.countSession.findUnique({
    where: { id: sessionId },
    select: { scopeDepartment: true, scopeDepartmentCode: true, storeId: true },
  });
  if (!session) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  const scope = await getCountStoreScope();
  assertCountSessionInStore(session.storeId, scope);
  return effectiveScopeDepartment(session);
}

/** Active catalog products in the session department only (blind count — no stock/cost). */
export async function listCountSessionProducts(sessionId: string): Promise<CountQueueProduct[]> {
  const scopeDepartment = await loadSessionScopeCode(sessionId);
  if (!scopeDepartment) return [];

  const refs = await loadCountDepartmentRefs(prisma);
  const rows = await prisma.product.findMany({
    where: {
      ...productDepartmentWhere(scopeDepartment, refs),
      catalogActive: true,
      mergedIntoId: null,
      isManufactured: false,
    },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      barcode: true,
      yieldMeasureUnit: true,
      packMeasureUnit: true,
      unitType: true,
    },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    barcode: row.barcode,
    defaultUnit: productSellableBaseUnit(row),
  }));
}