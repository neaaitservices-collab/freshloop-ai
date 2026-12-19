import type { Department } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import type { CountQueueProduct } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { productSellableBaseUnit } from '@/lib/domains/inventory/countSessions/countUnitConversion';

async function loadSessionDepartment(sessionId: string): Promise<Department | null> {
  const session = await prisma.countSession.findUnique({
    where: { id: sessionId },
    select: { scopeDepartment: true },
  });
  if (!session) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  return session.scopeDepartment;
}

/** Active catalog products in the session department only (blind count — no stock/cost). */
export async function listCountSessionProducts(sessionId: string): Promise<CountQueueProduct[]> {
  const scopeDepartment = await loadSessionDepartment(sessionId);
  if (!scopeDepartment) return [];

  const rows = await prisma.product.findMany({
    where: {
      department: scopeDepartment,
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