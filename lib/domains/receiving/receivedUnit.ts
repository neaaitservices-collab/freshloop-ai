import {
  isReceiveContainer,
  isReceivePickerUnit,
  type ReceivePickerUnit,
} from '@/lib/domains/receiving/invoiceUnitKind';
import {
  catalogUnitFromLegacy,
  conversionFactor,
  isYieldMeasureUnit,
  measureKindOf,
  sellableUnitCount,
  unitCostChangeWarning,
  type MeasureKind,
  type YieldMeasureUnit,
} from '@/lib/domains/receiving/units';
import { formatCad } from '@/lib/utils/money';

export { isReceiveContainer, isReceivePickerUnit, type ReceivePickerUnit };

export interface ReceivedStockPlan {
  stockQty: number;
  stockUnit: string;
  /** Cost of one stock unit. */
  unitCost: number;
  /** Receiver-facing conversion, for example "1.00 cs / 10 lb". */
  summary: string;
}

export interface ReceivedStockInput {
  receivedQty: number;
  receivedUnit: ReceivePickerUnit;
  /** Cost of one received unit (one bag, one kilogram, one each). */
  unitCost: number;
  packSize: number;
  yieldMultiplier: number;
  splitFactor: number;
  /** Item stock unit: lb, units, kg, L, … */
  stockUnit: string;
  /** Pack measure, used only when weight or volume has to cross into a count. */
  packUnit?: string | null;
}

/** Stock label from the catalog yield unit, then the legacy unit type. */
export function itemStockUnit(input: {
  yieldMeasureUnit?: string | null;
  packMeasureUnit?: string | null;
  unitType?: string | null;
}): string {
  const yieldUnit = input.yieldMeasureUnit?.trim() ?? '';
  if (yieldUnit === 'lbs') return 'lb';
  if (yieldUnit === 'each' || yieldUnit === 'unit' || yieldUnit === 'units') return 'units';
  if (isYieldMeasureUnit(yieldUnit)) return yieldUnit;
  const mapped = catalogUnitFromLegacy(input.unitType ?? 'UNIT', input.packMeasureUnit);
  if (mapped === 'each' || mapped === 'units') return 'units';
  return mapped;
}

function measureForLabel(label: string): YieldMeasureUnit | null {
  if (label === 'units' || label === 'unit' || label === 'each') return 'units';
  if (label === 'lbs') return 'lb';
  return isYieldMeasureUnit(label) ? label : null;
}

function receiveMeasure(unit: ReceivePickerUnit): YieldMeasureUnit | null {
  switch (unit) {
    case 'each':
      return 'each';
    case 'lb':
      return 'lb';
    case 'kg':
      return 'kg';
    case 'g':
      return 'g';
    case 'L':
      return 'L';
    case 'ml':
      return 'ml';
    default:
      return null;
  }
}

function roundQty(value: number, kind: MeasureKind | 'container'): number {
  const digits = kind === 'weight' || kind === 'volume' ? 2 : 4;
  return Number(value.toFixed(digits));
}

function formatQty(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}

function moneyPerStock(total: number, stockQty: number): number {
  if (!(stockQty > 0)) return 0;
  return Number((total / stockQty).toFixed(4));
}

function blocked(received: string, stock: string, receivedKind: MeasureKind, stockKind: MeasureKind): string {
  return `Cannot convert ${received} to ${stock}. ${receivedKind} and ${stockKind} are different measure types.`;
}

/**
 * Convert one received line into the item's stock unit.
 * Containers multiply by pack × multiplier ÷ split. Weight and volume convert inside one type.
 */
export function convertReceivedToStock(
  input: ReceivedStockInput
): { ok: true; plan: ReceivedStockPlan } | { ok: false; error: string } {
  if (!Number.isFinite(input.receivedQty) || !(input.receivedQty > 0)) {
    return { ok: false, error: 'Received quantity must be greater than 0.' };
  }
  if (!Number.isFinite(input.unitCost) || input.unitCost < 0) {
    return { ok: false, error: 'Received unit cost must be zero or greater.' };
  }
  const stockUnit = itemStockUnit({ yieldMeasureUnit: input.stockUnit, unitType: input.stockUnit });
  const stockMeasure = measureForLabel(stockUnit);
  const stockKind = stockMeasure ? measureKindOf(stockMeasure) : null;
  if (!stockMeasure || !stockKind) {
    return { ok: false, error: 'Choose a stock unit from the catalog before this line can convert.' };
  }

  if (isReceiveContainer(input.receivedUnit)) {
    const sellable = sellableUnitCount(input.packSize, input.yieldMultiplier, input.splitFactor);
    if (!(sellable > 0)) {
      return { ok: false, error: 'Pack size did not produce any retail units.' };
    }
    const stockQty = roundQty(input.receivedQty * sellable, 'container');
    const unitCost = moneyPerStock(input.unitCost, sellable);
    return {
      ok: true,
      plan: {
        stockQty,
        stockUnit,
        unitCost,
        summary: `${input.receivedQty.toFixed(2)} cs / ${formatQty(stockQty)} ${stockUnit}`,
      },
    };
  }

  const receivedMeasure = receiveMeasure(input.receivedUnit);
  const receivedKind = receivedMeasure ? measureKindOf(receivedMeasure) : null;
  if (!receivedMeasure || !receivedKind) {
    return { ok: false, error: `Cannot convert ${input.receivedUnit} to ${stockUnit}.` };
  }

  if (receivedKind === stockKind) {
    const factor = conversionFactor(receivedMeasure, stockMeasure);
    if (factor == null) {
      return { ok: false, error: `Cannot convert ${input.receivedUnit} to ${stockUnit}.` };
    }
    const stockQty = roundQty(input.receivedQty * factor, stockKind);
    if (!(stockQty > 0)) {
      return { ok: false, error: `Cannot convert ${input.receivedUnit} to ${stockUnit}.` };
    }
    const unitCost =
      stockKind === 'count' ? Number(input.unitCost.toFixed(4)) : moneyPerStock(input.receivedQty * input.unitCost, stockQty);
    return {
      ok: true,
      plan: { stockQty, stockUnit, unitCost, summary: `${formatQty(stockQty)} ${stockUnit}` },
    };
  }

  const mapped = stockFromPack(input, receivedMeasure, stockUnit);
  if (mapped) return { ok: true, plan: mapped };
  return { ok: false, error: blocked(input.receivedUnit, stockUnit, receivedKind, stockKind) };
}

/** Weight or volume into a count, only when the pack unit is that same measure. */
function stockFromPack(
  input: ReceivedStockInput,
  receivedMeasure: YieldMeasureUnit,
  stockUnit: string
): ReceivedStockPlan | null {
  const packLabel = input.packUnit?.trim() ?? '';
  const packMeasure = measureForLabel(packLabel === 'each' ? 'units' : packLabel);
  if (!packMeasure) return null;
  const toPack = conversionFactor(receivedMeasure, packMeasure);
  if (toPack == null || !(input.packSize > 0)) return null;
  const sellable = sellableUnitCount(input.packSize, input.yieldMultiplier, input.splitFactor);
  if (!(sellable > 0)) return null;
  const inPack = input.receivedQty * toPack;
  const stockQty = roundQty((inPack / input.packSize) * sellable, 'count');
  if (!(stockQty > 0)) return null;
  return {
    stockQty,
    stockUnit,
    unitCost: moneyPerStock(input.receivedQty * input.unitCost, stockQty),
    summary: `${formatQty(stockQty)} ${stockUnit}`,
  };
}

/**
 * Warn when the converted unit cost moves more than the store threshold.
 * A null threshold means the settings column is absent, so the 50% guard applies.
 */
export function receivedCostMoveWarning(
  lastCost: number,
  nextCost: number,
  thresholdPct: number | null
): string | null {
  if (thresholdPct == null || !Number.isFinite(thresholdPct) || thresholdPct < 0) {
    return unitCostChangeWarning(lastCost, nextCost);
  }
  if (!(lastCost > 0) || !Number.isFinite(nextCost) || nextCost < 0) return null;
  const changePct = (Math.abs(nextCost - lastCost) / lastCost) * 100;
  if (changePct > thresholdPct) {
    const shown = Number.isInteger(thresholdPct) ? String(thresholdPct) : String(thresholdPct);
    return `Unit cost moves more than ${shown}% (${formatCad(lastCost)} to ${formatCad(nextCost)}). Confirm this price before receiving.`;
  }
  return null;
}
