import type { UnitType } from '@prisma/client';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import { convertQuantityBetweenUnits } from '@/lib/domains/receiving/receiveUnitMath';

const UNIT_TYPE_TO_ABBREV: Record<UnitType, string> = {
  KG: 'kg',
  LBS: 'lb',
  LITER: 'L',
  ML: 'ml',
  UNIT: 'each',
  BUNCH: 'each',
  LOAF: 'each',
  TUB: 'each',
  CASE: 'case',
};

export function bomUnitToAbbrev(unit: UnitType): string {
  return UNIT_TYPE_TO_ABBREV[unit] ?? 'each';
}

export function sellableQtyFromBomQty(input: {
  bomQty: number;
  bomUnit: UnitType;
  product: {
    receivePackSize?: number | null;
    splitFactor?: number | null;
    casePackSize?: number | null;
    yieldMultiplier?: number | { toString(): string } | null;
    packUnit?: { abbreviation: string } | null;
    yieldUnit?: { abbreviation: string } | null;
  };
  units: CatalogUnitRecord[];
}): number {
  const packAbbrev =
    input.product.packUnit?.abbreviation ??
    (input.bomUnit === 'LBS' || input.bomUnit === 'KG' ? 'lb' : 'each');
  const yieldAbbrev = input.product.yieldUnit?.abbreviation ?? packAbbrev;
  const bomAbbrev = bomUnitToAbbrev(input.bomUnit);
  let inYield = input.bomQty;
  if (bomAbbrev !== yieldAbbrev) {
    inYield = convertQuantityBetweenUnits({
      quantity: input.bomQty,
      fromAbbrev: bomAbbrev,
      toAbbrev: yieldAbbrev,
      units: input.units,
    });
  }
  const rawMultiplier = input.product.yieldMultiplier;
  const numericMultiplier =
    rawMultiplier == null
      ? 1
      : typeof rawMultiplier === 'number'
        ? rawMultiplier
        : Number(rawMultiplier.toString());
  const multiplier = numericMultiplier > 0 ? numericMultiplier : 1;
  return Number((inYield * multiplier).toFixed(6));
}

export function casesFromSellableQty(sellableQty: number, sellablePerCase: number): number {
  if (!(sellablePerCase > 0)) return 0;
  return Number((sellableQty / sellablePerCase).toFixed(6));
}