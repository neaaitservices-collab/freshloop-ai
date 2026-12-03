/** Minimum gross sales ($) before waste % is shown (avoids absurd ratios with tiny denominators). */
export const MIN_GROSS_SALES_FOR_WASTE_RATIO = 100;

import { addCalendarDays, torontoRange, torontoToday } from '@/lib/domains/stats/storeTime';

/** Rolling window for waste KPI and admin rescue/waste charts (days). */
export const DEFAULT_KPI_LOOKBACK_DAYS = 30;

/** America/Toronto calendar days, half-open [startUtc, endUtc). */
export function kpiLookbackRange(
  lookbackDays: number = DEFAULT_KPI_LOOKBACK_DAYS,
  now: Date = new Date()
): { startDate: Date; endDate: Date; endExclusive: true } {
  const to = torontoToday(now);
  const from = addCalendarDays(to, -(lookbackDays - 1));
  return halfOpenWasteBounds(torontoRange(from, to));
}

/**
 * Half-open [startUtc, endUtc) for a caller-supplied store range.
 * kpiLookbackRange stays an inclusive lookback and is not used here.
 */
export function halfOpenWasteBounds(range: { startUtc: Date; endUtc: Date }): {
  startDate: Date;
  endDate: Date;
  endExclusive: true;
} {
  return {
    startDate: range.startUtc,
    endDate: range.endUtc,
    endExclusive: true,
  };
}

/**
 * Headline for the admin waste card. A null ratio (sales under the floor) stays a dash.
 * Callers must not substitute an unofficial percentage in that case.
 */
export function officialWastePctLabel(wastePct: number | null | undefined): string {
  if (wastePct == null || !Number.isFinite(wastePct)) return '—';
  if (wastePct > 100) return '>100%';
  return `${wastePct.toFixed(1)}%`;
}

/**
 * A window with no priced ledger rows is missing, not zero.
 * A counted zero stays zero.
 */
export function ledgerAmountWhenPresent(amount: number, rowCount: number): number | null {
  if (!Number.isFinite(rowCount) || rowCount <= 0) return null;
  if (!Number.isFinite(amount)) return null;
  return Number(amount.toFixed(2));
}

/** Missing money is an em dash. A real zero stays $0.00. */
export function ledgerMoneyLabel(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount).toFixed(2);
  return amount < 0 ? `−$${abs}` : `$${abs}`;
}

/**
 * waste $ ÷ (on-hand at cost + transfers to production at cost).
 * Returns null when the denominator is not positive.
 */
export function computeWastePctOfStockHandled(
  totalWasteValue: number,
  onHandAtCost: number,
  transfersToProductionAtCost: number
): number | null {
  const handled = onHandAtCost + transfersToProductionAtCost;
  if (!Number.isFinite(handled) || handled <= 0) return null;
  if (!Number.isFinite(totalWasteValue) || totalWasteValue < 0) return 0;
  const pct = (totalWasteValue / handled) * 100;
  return Number(Math.min(999.99, pct).toFixed(2));
}

export function computeWastePct(
  totalWasteValue: number,
  grossSalesRevenue: number
): number | null {
  if (!Number.isFinite(grossSalesRevenue) || grossSalesRevenue < MIN_GROSS_SALES_FOR_WASTE_RATIO) {
    return null;
  }
  if (!Number.isFinite(totalWasteValue) || totalWasteValue <= 0) {
    return 0;
  }
  const pct = (totalWasteValue / grossSalesRevenue) * 100;
  return Number(Math.min(999.99, pct).toFixed(2));
}
