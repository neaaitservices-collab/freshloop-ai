import type { StatsReportModel } from '@/lib/domains/stats/adminStatsReportExport';
import type { StatsItemBreakdown } from '@/lib/domains/stats/statsItemBreakdowns';
import { fromCents, toCents } from '@/lib/utils/money';

export type AdminStatsShrinkDiscard = {
  id: string;
  name: string;
  qty: number;
  unit: string | null;
  cost: number;
};

export type AdminStatsShrinkBreakdown = {
  total: number | null;
  discards: AdminStatsShrinkDiscard[];
  scrapsTotal: number | null;
  netCountLoss: number | null;
  countLoss: number | null;
  countGain: number | null;
  itemDetailsAvailable: boolean;
};

function findUsd(model: StatsReportModel, label: string): number | null {
  return model.storeRows.find((row) => row.label === label)?.usd ?? null;
}

function compareDiscardCostDesc(a: AdminStatsShrinkDiscard, b: AdminStatsShrinkDiscard): number {
  if (b.cost !== a.cost) return b.cost - a.cost;
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
}

/** Discard rows only. Scrap-bucket entries stay out of the item list. */
export function discardItemsFromKnownWaste(
  knownWasteByItem: StatsItemBreakdown | null | undefined
): AdminStatsShrinkDiscard[] {
  const discards: AdminStatsShrinkDiscard[] = [];
  for (const item of knownWasteByItem?.items ?? []) {
    if (item.kind !== 'discard') continue;
    discards.push({
      id: item.id,
      name: item.name,
      qty: item.qty,
      unit: item.unitType,
      cost: item.amount,
    });
  }
  discards.sort(compareDiscardCostDesc);
  return discards;
}

export function shrinkDiscardCostTotal(discards: readonly AdminStatsShrinkDiscard[]): number {
  const cents = discards.reduce((sum, row) => sum + toCents(row.cost), 0);
  return fromCents(cents);
}

/**
 * Screen Shrink total is the existing Total shrink amount.
 * Parts: discarded-item $ + scraps + net count loss.
 * Net count loss is max(0, count loss − count gain); a count gain does not
 * reduce Shrink below known waste.
 */
export function buildAdminStatsShrinkBreakdown(
  model: StatsReportModel,
  knownWasteByItem?: StatsItemBreakdown | null
): AdminStatsShrinkBreakdown {
  return {
    total: findUsd(model, 'Total shrink'),
    discards: discardItemsFromKnownWaste(knownWasteByItem),
    scrapsTotal: findUsd(model, 'Scrap buckets (at cost)'),
    netCountLoss: findUsd(model, 'Net count loss (used in shrink)'),
    countLoss: findUsd(model, 'Gross count loss'),
    countGain: findUsd(model, 'Gross count gain'),
    itemDetailsAvailable: knownWasteByItem != null,
  };
}

export function shrinkPartsSum(breakdown: AdminStatsShrinkBreakdown): number | null {
  if (breakdown.scrapsTotal == null || breakdown.netCountLoss == null) return null;
  return fromCents(
    toCents(shrinkDiscardCostTotal(breakdown.discards)) +
      toCents(breakdown.scrapsTotal) +
      toCents(breakdown.netCountLoss)
  );
}
