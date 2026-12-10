import {
  conversionFactor,
  isYieldMeasureUnit,
  type YieldMeasureUnit,
} from '@/lib/domains/receiving/units';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';

const UNIT_ALIASES: Record<string, YieldMeasureUnit> = {
  l: 'L',
  liter: 'L',
  litres: 'L',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  kilogram: 'kg',
  kilograms: 'kg',
  gram: 'g',
  grams: 'g',
  milliliter: 'ml',
  milliliters: 'ml',
  ounce: 'oz',
  ounces: 'oz',
  unit: 'units',
  each: 'each',
  pcs: 'units',
  pc: 'units',
};

function canonicalYieldUnit(raw: string): YieldMeasureUnit | null {
  const trimmed = raw.trim();
  if (isYieldMeasureUnit(trimmed)) return trimmed;
  const alias = UNIT_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  return null;
}

/** Convert a counted quantity in `fromUnit` to the product sellable base unit. */
export function convertCountedQtyToBase(input: {
  quantity: number;
  fromUnit: string;
  baseUnit: string;
}): number {
  const qty = input.quantity;
  if (!Number.isFinite(qty) || qty < 0 || qty > 1_000_000) {
    throw new InventoryLedgerError(
      'Counted quantity must be between 0 and 1,000,000.',
      'INVALID_COUNT_QTY',
      400
    );
  }
  const from = canonicalYieldUnit(input.fromUnit);
  const base = canonicalYieldUnit(input.baseUnit);
  if (!from || !base) {
    throw new InventoryLedgerError(
      'Choose a unit from the store catalog.',
      'INVALID_COUNT_UNIT',
      400
    );
  }
  if (from === base) return Number(qty.toFixed(4));
  const factor = conversionFactor(from, base);
  if (factor == null) {
    throw new InventoryLedgerError(
      `Cannot convert ${from} to ${base}. Use the same measure type.`,
      'INVALID_COUNT_UNIT',
      400
    );
  }
  return Number((qty * factor).toFixed(4));
}

/** Express `unitCost` per `toUnit` when it is quoted per `fromUnit`. */
export function convertUnitCostBetweenMeasures(
  unitCost: number,
  fromUnit: string,
  toUnit: string
): number | null {
  if (!Number.isFinite(unitCost)) return null;
  const from = canonicalYieldUnit(fromUnit);
  const to = canonicalYieldUnit(toUnit);
  if (!from || !to) return null;
  if (from === to) return Number(unitCost.toFixed(6));
  const factor = conversionFactor(from, to);
  if (factor == null) return null;
  return Number((unitCost / factor).toFixed(6));
}

export function productSellableBaseUnit(input: {
  yieldMeasureUnit: string | null;
  packMeasureUnit: string | null;
  unitType: string;
}): string {
  const yieldUnit = input.yieldMeasureUnit?.trim();
  if (yieldUnit) return yieldUnit;
  const packUnit = input.packMeasureUnit?.trim();
  if (packUnit) return packUnit;
  if (input.unitType === 'LBS') return 'lb';
  if (input.unitType === 'LITER') return 'L';
  return 'units';
}