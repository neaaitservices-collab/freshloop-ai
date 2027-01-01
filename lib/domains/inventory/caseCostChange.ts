/**
 * FreshLoop case-cost change indicator helpers.
 * Pure comparison of the displayed case cost against the previous receipt cost.
 */
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';
import {
  isWeighedInvoiceLine,
  productHasNonWeightPack,
} from '@/lib/domains/receiving/weighedInvoiceLine';

export type CaseCostChangeNone = { kind: 'none' };

export type CaseCostChangeValue = {
  kind: 'up' | 'down';
  current: number;
  previous: number;
  delta: number;
};

export type CaseCostChange = CaseCostChangeNone | CaseCostChangeValue;

function roundCents(value: number): number {
  return Number(value.toFixed(2));
}

function positiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Case cost of one receipt: unit cost × sellable qty ÷ cases, rounded to cents.
 * Weighed LB/LBS/KG lines that preserved a bag or case pack are skipped: their
 * unit cost is per pound, not a case cost.
 */
export function receiptCaseCost(row: {
  unitCostAtTime: number | null | undefined;
  qtyChange: number | null | undefined;
  qtyCases: number | null | undefined;
  snapshotPackUnit?: string | null;
  originalUnitAbbrev?: string | null;
  packMeasureUnit?: string | null;
  unitType?: string | null;
  receivePackSize?: number | null;
}): number | null {
  const invoiceUnit = row.originalUnitAbbrev?.trim() || row.snapshotPackUnit;
  if (
    isWeighedInvoiceLine(invoiceUnit) &&
    productHasNonWeightPack({
      packMeasureUnit: row.packMeasureUnit,
      unitType: row.unitType,
      receivePackSize: row.receivePackSize,
    })
  ) {
    return null;
  }
  const unitCostAtTime = row.unitCostAtTime;
  const qtyChange = row.qtyChange;
  const qtyCases = row.qtyCases;
  if (
    unitCostAtTime == null ||
    qtyChange == null ||
    qtyCases == null ||
    !Number.isFinite(unitCostAtTime) ||
    !Number.isFinite(qtyChange) ||
    !Number.isFinite(qtyCases) ||
    unitCostAtTime <= 0 ||
    qtyChange <= 0 ||
    qtyCases <= 0
  ) {
    return null;
  }
  return roundCents((unitCostAtTime * qtyChange) / qtyCases);
}

/**
 * First receipt (newest first) whose case cost differs from the current displayed cost.
 * Receipts that match the current cost to the cent are skipped.
 */
export function pickPreviousCaseCost(
  currentCaseCost: number | null | undefined,
  receiptCaseCostsNewestFirst: ReadonlyArray<number | null | undefined>
): number | null {
  if (!positiveFinite(currentCaseCost)) return null;
  const current = roundCents(currentCaseCost);
  for (const receiptCost of receiptCaseCostsNewestFirst) {
    if (!positiveFinite(receiptCost)) continue;
    const previous = roundCents(receiptCost);
    if (previous !== current) return previous;
  }
  return null;
}

export function computeCaseCostChange(input: {
  currentCaseCost: number | null | undefined;
  previousCaseCost: number | null | undefined;
}): CaseCostChange {
  const currentRaw = input.currentCaseCost;
  const previousRaw = input.previousCaseCost;
  if (!positiveFinite(currentRaw) || !positiveFinite(previousRaw)) {
    return { kind: 'none' };
  }
  const current = roundCents(currentRaw);
  const previous = roundCents(previousRaw);
  if (current === previous) return { kind: 'none' };
  const delta = roundCents(current - previous);
  return {
    kind: current > previous ? 'up' : 'down',
    current,
    previous,
    delta,
  };
}

export function formatPreviousCaseCost(previous: number): string {
  return formatCurrency(previous);
}

export function caseCostChangeAccessibleLabel(change: CaseCostChange): string {
  if (change.kind === 'none') return '';
  const previous = formatPreviousCaseCost(change.previous);
  const amount = formatCurrency(Math.abs(change.delta));
  return change.kind === 'up'
    ? `Previous case cost ${previous}, up ${amount}`
    : `Previous case cost ${previous}, down ${amount}`;
}
