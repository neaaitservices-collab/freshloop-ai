import { Prisma, UnitDimension } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';

export type CatalogUnitRecord = {
  id: string;
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
  factorToBase: number;
  archived: boolean;
};

const select = {
  id: true,
  name: true,
  abbreviation: true,
  dimension: true,
  factorToBase: true,
  archived: true,
} as const;

function rowFromDb(row: {
  id: string;
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
  factorToBase: Prisma.Decimal;
  archived: boolean;
}): CatalogUnitRecord {
  return {
    id: row.id,
    name: row.name,
    abbreviation: row.abbreviation,
    dimension: row.dimension,
    factorToBase: Number(row.factorToBase),
    archived: row.archived,
  };
}

export async function listCatalogUnits(includeArchived: boolean): Promise<CatalogUnitRecord[]> {
  const rows = await prisma.catalogUnit.findMany({
    where: includeArchived ? undefined : { archived: false },
    orderBy: [{ archived: 'asc' }, { name: 'asc' }],
    select,
  });
  return rows.map(rowFromDb);
}

export async function findCatalogUnitByAbbrev(abbreviation: string): Promise<CatalogUnitRecord | null> {
  const normalized = abbreviation.trim().toLowerCase();
  if (!normalized) return null;
  const row = await prisma.catalogUnit.findFirst({
    where: { abbreviation: { equals: normalized, mode: 'insensitive' } },
    select,
  });
  return row ? rowFromDb(row) : null;
}

export async function catalogUnitUsage(unitId: string): Promise<{
  products: number;
  ledgerRows: number;
  deliveries: number;
}> {
  const unit = await prisma.catalogUnit.findUnique({
    where: { id: unitId },
    select: { abbreviation: true },
  });
  if (!unit) return { products: 0, ledgerRows: 0, deliveries: 0 };
  const abbrev = unit.abbreviation;
  const [products, ledgerRows, deliveries] = await Promise.all([
    prisma.product.count({
      where: { OR: [{ packUnitId: unitId }, { yieldUnitId: unitId }] },
    }),
    prisma.inventoryTransaction.count({
      where: {
        OR: [{ snapshotPackUnit: abbrev }, { snapshotPackUnit: abbrev.toUpperCase() }],
      },
    }),
    prisma.receivingDelivery.count({
      where: {
        OR: [
          { packUnitAbbrev: abbrev },
          { yieldUnitAbbrev: abbrev },
          { originalUnitAbbrev: abbrev },
        ],
      },
    }),
  ]);
  return { products, ledgerRows, deliveries };
}

export async function createCatalogUnit(input: {
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
  factorToBase: number;
}): Promise<CatalogUnitRecord> {
  const name = input.name.trim();
  const abbreviation = input.abbreviation.trim().toLowerCase();
  if (!name) throw new Error('Unit name is required.');
  if (!abbreviation) throw new Error('Unit abbreviation is required.');
  if (!(input.factorToBase > 0)) throw new Error('Factor to base must be greater than zero.');
  const row = await prisma.catalogUnit.create({
    data: {
      name,
      abbreviation,
      dimension: input.dimension,
      factorToBase: new Prisma.Decimal(Number(input.factorToBase.toFixed(6))),
    },
    select,
  });
  return rowFromDb(row);
}

export async function updateCatalogUnit(
  unitId: string,
  input: {
    name?: string;
    abbreviation?: string;
    dimension?: UnitDimension;
    factorToBase?: number;
    archived?: boolean;
  }
): Promise<CatalogUnitRecord> {
  const data: Prisma.CatalogUnitUpdateInput = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new Error('Unit name is required.');
    data.name = name;
  }
  if (input.abbreviation !== undefined) {
    const abbreviation = input.abbreviation.trim().toLowerCase();
    if (!abbreviation) throw new Error('Unit abbreviation is required.');
    data.abbreviation = abbreviation;
  }
  if (input.dimension !== undefined) data.dimension = input.dimension;
  if (input.factorToBase !== undefined) {
    if (!(input.factorToBase > 0)) throw new Error('Factor to base must be greater than zero.');
    data.factorToBase = new Prisma.Decimal(Number(input.factorToBase.toFixed(6)));
  }
  if (input.archived !== undefined) data.archived = input.archived;
  const row = await prisma.catalogUnit.update({ where: { id: unitId }, data, select });
  return rowFromDb(row);
}

export async function deleteCatalogUnit(unitId: string): Promise<void> {
  const usage = await catalogUnitUsage(unitId);
  const total = usage.products + usage.ledgerRows + usage.deliveries;
  if (total > 0) {
    throw new Error(
      'This unit is used on products or ledger rows. Archive it instead of deleting.'
    );
  }
  await prisma.catalogUnit.delete({ where: { id: unitId } });
}

export async function archiveCatalogUnit(unitId: string): Promise<CatalogUnitRecord> {
  return updateCatalogUnit(unitId, { archived: true });
}