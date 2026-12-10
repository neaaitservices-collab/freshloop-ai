import { conversionFactor, isYieldMeasureUnit } from '@/lib/domains/receiving/units';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';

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
  const from = input.fromUnit.trim().toLowerCase();
  const base = input.baseUnit.trim().toLowerCase();
  if (from === base) return Number(qty.toFixed(4));
  if (!isYieldMeasureUnit(from) || !isYieldMeasureUnit(base)) {
    throw new InventoryLedgerError(
      'Choose a unit from the store catalog.',
      'INVALID_COUNT_UNIT',
      400
    );
  }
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