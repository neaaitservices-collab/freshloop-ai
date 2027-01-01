import { Department } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';

export interface CatalogProductRow {
  id: string;
  name: string;
  barcode: string | null;
  department: Department;
  casePackSize: number;
  receivePackSize: number;
  standardCostPerUnit: number;
  standardCostPerCase: number;
}

/** Active purchasable catalog for the receive product picker. Blank query returns the first page. */
export async function searchActiveCatalog(
  query: string,
  limit = 20
): Promise<Array<{ id: string; name: string; supplier: string | null }>> {
  const q = query.trim().slice(0, 80);
  const take = Math.min(20, Math.max(1, limit));
  return prisma.product.findMany({
    where: {
      catalogActive: true,
      mergedIntoId: null,
      isManufactured: false,
      ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    },
    orderBy: { name: 'asc' },
    take,
    select: { id: true, name: true, supplier: true, barcode: true },
  });
}

/** Live product catalog for OCR matching (no in-memory demo fallback). */
export async function loadProductCatalog(): Promise<CatalogProductRow[]> {
  const dbProducts = await prisma.product.findMany({
    where: { isManufactured: false, catalogActive: true, mergedIntoId: null },
    orderBy: { name: 'asc' },
  });
  return dbProducts.map((p) => {
    const pack = p.casePackSize && p.casePackSize > 0 ? p.casePackSize : 1;
    const receivePack = p.receivePackSize && p.receivePackSize > 0 ? p.receivePackSize : pack;
    const unitStd = p.standardCost ?? 0;
    return {
      id: p.id,
      name: p.name,
      barcode: p.barcode,
      department: p.department,
      casePackSize: pack,
      receivePackSize: receivePack,
      standardCostPerUnit: unitStd,
      standardCostPerCase: Number((unitStd * pack).toFixed(2)),
    };
  });
}
