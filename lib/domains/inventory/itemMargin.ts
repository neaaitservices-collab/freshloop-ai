/**
 * FreshLoop catalog card margin: shelf price vs cost per sellable unit.
 * Cost uses the same case-cost and sellable-unit helpers as Inventory and Item settings.
 */
import {
  catalogDisplayCaseCost,
  formatCurrency,
  resolvePricingEconomics,
  sellableUnitsPerCase,
} from '@/lib/domains/receiving/yieldPricing';

const DEFAULT_TARGET_MARGIN = 0.4;

export type ItemMarginInput = {
  retailPrice?: number | null;
  receiveCaseCost?: number | null;
  unitCost?: number | null;
  receivePackSize?: number | null;
  casePackSize?: number | null;
  splitFactor?: number | null;
  yieldMultiplier?: number | null;
  targetMargin?: number | null;
};

export type ItemMarginNone = { kind: 'none' };

export type ItemMarginValue = {
  kind: 'value';
  marginPct: number;
  profitPerUnit: number;
  targetMargin: number;
  belowTarget: boolean;
};

export type ItemMarginResult = ItemMarginNone | ItemMarginValue;

function packForPricing(input: ItemMarginInput): number {
  const receivePackSize = input.receivePackSize ?? 0;
  const casePackSize = input.casePackSize ?? 0;
  return receivePackSize > 0 ? receivePackSize : casePackSize > 0 ? casePackSize : 1;
}

function splitForPricing(input: ItemMarginInput): number {
  const splitFactor = input.splitFactor ?? 0;
  return splitFactor > 0 ? splitFactor : 1;
}

function resolvedTargetMargin(targetMargin: number | null | undefined): number {
  return typeof targetMargin === 'number' && Number.isFinite(targetMargin) && targetMargin > 0
    ? targetMargin
    : DEFAULT_TARGET_MARGIN;
}

function caseCostForMargin(input: ItemMarginInput, pack: number, split: number): number | null {
  const unitCost = input.unitCost ?? 0;
  const displayed = catalogDisplayCaseCost({
    receiveCaseCost: input.receiveCaseCost ?? null,
    standardCost: unitCost,
    packSize: pack * (input.yieldMultiplier ?? 1),
    splitFactor: split,
  });
  if (displayed != null && displayed > 0) return displayed;
  if (!(unitCost > 0)) return null;
  return (
    resolvePricingEconomics({
      standardCost: unitCost,
      packSize: pack,
      splitFactor: split,
    })?.caseCost ?? null
  );
}

/** Margin % and profit per sellable unit. Missing price or cost returns `{ kind: 'none' }`. */
export function computeItemMargin(input: ItemMarginInput): ItemMarginResult {
  const retailPrice = input.retailPrice;
  if (retailPrice == null || !Number.isFinite(retailPrice) || retailPrice <= 0) {
    return { kind: 'none' };
  }

  const pack = packForPricing(input);
  const split = splitForPricing(input);
  const multiplier = input.yieldMultiplier ?? 1;
  const caseCost = caseCostForMargin(input, pack, split);
  if (caseCost == null || !Number.isFinite(caseCost) || caseCost <= 0) {
    return { kind: 'none' };
  }

  const sellable = sellableUnitsPerCase(pack, split, multiplier);
  if (!(sellable > 0) || !Number.isFinite(sellable)) {
    return { kind: 'none' };
  }

  const costPerSellableUnit = caseCost / sellable;
  if (!Number.isFinite(costPerSellableUnit) || costPerSellableUnit <= 0) {
    return { kind: 'none' };
  }

  const profitPerUnit = retailPrice - costPerSellableUnit;
  const marginPct = (profitPerUnit / retailPrice) * 100;
  if (!Number.isFinite(profitPerUnit) || !Number.isFinite(marginPct)) {
    return { kind: 'none' };
  }

  const targetMargin = resolvedTargetMargin(input.targetMargin);
  return {
    kind: 'value',
    marginPct,
    profitPerUnit,
    targetMargin,
    belowTarget: marginPct / 100 < targetMargin,
  };
}

/** One decimal place, including a minus sign for a negative margin. */
export function formatMarginPct(marginPct: number): string {
  if (!Number.isFinite(marginPct)) return '—';
  return `${marginPct.toFixed(1)}%`;
}

export function formatProfitPerUnit(profitPerUnit: number, unit: string): string {
  return `${formatCurrency(profitPerUnit)}/${unit}`;
}

export function formatTargetMarginPct(targetMargin: number): string {
  const pct = targetMargin * 100;
  if (!Number.isFinite(pct)) return '—';
  const rounded = Math.round(pct);
  return Math.abs(pct - rounded) < 1e-9 ? `${rounded}%` : `${pct.toFixed(1)}%`;
}

export function itemMarginAccessibleLabel(
  result: ItemMarginResult,
  targetMargin?: number | null
): string {
  if (result.kind === 'none') {
    return `Margin unavailable, target ${formatTargetMarginPct(resolvedTargetMargin(targetMargin))}`;
  }
  return `Margin ${formatMarginPct(result.marginPct)}, target ${formatTargetMarginPct(result.targetMargin)}`;
}
