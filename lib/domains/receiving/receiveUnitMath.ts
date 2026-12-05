import type { UnitDimension } from '@prisma/client';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';

export class ReceiveUnitMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReceiveUnitMismatchError';
  }
}

const CONTAINER_ABBREVS = new Set(['case', 'bag', 'box', 'flat', 'tray', 'pail']);

function unitMap(units: CatalogUnitRecord[]): Map<string, CatalogUnitRecord> {
  const map = new Map<string, CatalogUnitRecord>();
  for (const unit of units) {
    map.set(unit.abbreviation.toLowerCase(), unit);
  }
  return map;
}

export function resolveCatalogUnit(
  abbrev: string,
  units: CatalogUnitRecord[]
): CatalogUnitRecord | null {
  return unitMap(units).get(abbrev.trim().toLowerCase()) ?? null;
}

export function dimensionsCompatible(
  left: UnitDimension,
  right: UnitDimension
): boolean {
  if (left === right) return true;
  if (left === 'container' || right === 'container') return true;
  return false;
}

export function convertQuantityBetweenUnits(input: {
  quantity: number;
  fromAbbrev: string;
  toAbbrev: string;
  units: CatalogUnitRecord[];
}): number {
  const from = resolveCatalogUnit(input.fromAbbrev, input.units);
  const to = resolveCatalogUnit(input.toAbbrev, input.units);
  if (!from || !to) {
    throw new ReceiveUnitMismatchError('Unknown unit in conversion.');
  }
  if (!dimensionsCompatible(from.dimension, to.dimension)) {
    throw new ReceiveUnitMismatchError(
      `Cannot convert ${from.abbreviation} (${from.dimension}) to ${to.abbreviation} (${to.dimension}).`
    );
  }
  if (from.dimension === 'container' || to.dimension === 'container') {
    if (from.abbreviation === to.abbreviation) return input.quantity;
    throw new ReceiveUnitMismatchError('Container units do not convert across types.');
  }
  const baseAmount = input.quantity * from.factorToBase;
  return Number((baseAmount / to.factorToBase).toFixed(6));
}

export function sellableUnitsPerCaseFromCatalog(input: {
  packSize: number;
  packUnitAbbrev: string;
  yieldUnitAbbrev: string;
  yieldMultiplier: number;
  splitFactor: number;
  units: CatalogUnitRecord[];
}): number {
  const pack = Number(input.packSize);
  const multiplier = input.yieldMultiplier > 0 ? input.yieldMultiplier : 1;
  const split = input.splitFactor > 0 ? input.splitFactor : 1;
  const packUnit = resolveCatalogUnit(input.packUnitAbbrev, input.units);
  const yieldUnit = resolveCatalogUnit(input.yieldUnitAbbrev, input.units);
  if (!packUnit || !yieldUnit) return 0;
  if (!dimensionsCompatible(packUnit.dimension, yieldUnit.dimension)) {
    throw new ReceiveUnitMismatchError('Pack unit and yield unit must share a dimension.');
  }
  let inYield = pack * multiplier;
  if (packUnit.abbreviation !== yieldUnit.abbreviation) {
    inYield = convertQuantityBetweenUnits({
      quantity: pack * multiplier,
      fromAbbrev: packUnit.abbreviation,
      toAbbrev: yieldUnit.abbreviation,
      units: input.units,
    });
  }
  return Number((inYield / split).toFixed(6));
}

export function casesReceivedFromInvoiceLine(input: {
  quantity: number;
  quantityUnitAbbrev: string;
  packSize: number;
  packUnitAbbrev: string;
  yieldUnitAbbrev: string;
  yieldMultiplier: number;
  splitFactor: number;
  units: CatalogUnitRecord[];
}): number {
  const qtyUnit = resolveCatalogUnit(input.quantityUnitAbbrev, input.units);
  if (!qtyUnit) throw new ReceiveUnitMismatchError('Invoice line unit is not in the catalog.');
  const sellable = sellableUnitsPerCaseFromCatalog({
    packSize: input.packSize,
    packUnitAbbrev: input.packUnitAbbrev,
    yieldUnitAbbrev: input.yieldUnitAbbrev,
    yieldMultiplier: input.yieldMultiplier,
    splitFactor: input.splitFactor,
    units: input.units,
  });
  if (!(sellable > 0)) throw new ReceiveUnitMismatchError('Pack settings did not produce sellable units.');

  if (CONTAINER_ABBREVS.has(qtyUnit.abbreviation) || qtyUnit.dimension === 'container') {
    return Number(input.quantity.toFixed(6));
  }
  if (qtyUnit.abbreviation === 'case') {
    return Number(input.quantity.toFixed(6));
  }
  const yieldUnit = resolveCatalogUnit(input.yieldUnitAbbrev, input.units);
  if (!yieldUnit) throw new ReceiveUnitMismatchError('Yield unit is not in the catalog.');
  if (!dimensionsCompatible(qtyUnit.dimension, yieldUnit.dimension)) {
    throw new ReceiveUnitMismatchError('Invoice quantity unit does not match the product yield unit.');
  }
  const qtyInYield = convertQuantityBetweenUnits({
    quantity: input.quantity,
    fromAbbrev: qtyUnit.abbreviation,
    toAbbrev: yieldUnit.abbreviation,
    units: input.units,
  });
  return Number((qtyInYield / sellable).toFixed(6));
}

export function unitCostVariancePct(newUnitCost: number, benchmark: number): number | null {
  if (!(benchmark > 0) || !(newUnitCost >= 0)) return null;
  return Number((Math.abs(newUnitCost - benchmark) / benchmark) * 100);
}

export function unitCostExceedsPriceChangeThreshold(input: {
  newUnitCost: number;
  benchmarkUnitCost: number;
  thresholdPct: number;
}): boolean {
  const variance = unitCostVariancePct(input.newUnitCost, input.benchmarkUnitCost);
  if (variance === null) return false;
  return variance > input.thresholdPct;
}