import type { DepartmentStatsRow } from '@/lib/domains/stats/storeStatsTypes';
import { formatCadDigits } from '@/lib/utils/money';

export const PILOT_SALES_THRESHOLD = 1000;

const DEPARTMENT_ORDER = ['produce', 'grocery', 'kitchen'] as const;

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function pctOf(value: number, base: number): number | null {
  if (!(base > 0)) return null;
  return round2((value / base) * 100);
}

export function pctOfSales(sales: number, value: number): number | null {
  return pctOf(value, sales);
}

export function formatStatsPct(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n > 999) return '>999%';
  if (n < -999) return '<−999%';
  return `${n.toFixed(1)}%`;
}

export function formatStatsMoney(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const magnitude = formatCadDigits(Math.abs(n), 2);
  return n < 0 ? `−${magnitude}` : magnitude;
}

export function mergeDepartmentStatsRows(
  sales: ReadonlyArray<{ id: string; label: string; sales: number; marginSales: number; cogs: number }>,
  wasteSplit: ReadonlyArray<{
    id: string;
    label: string;
    discardDollars: number;
    scrapDollars: number;
  }>
): DepartmentStatsRow[] {
  const merged = new Map<string, DepartmentStatsRow>();
  const labelFor = (id: string, fallback: string) => {
    if (id === 'produce') return 'Produce';
    if (id === 'grocery') return 'Grocery';
    if (id === 'kitchen') return 'Kitchen';
    return fallback;
  };
  for (const row of sales) {
    merged.set(row.id, {
      id: row.id,
      label: row.label,
      sales: row.sales,
      marginSales: row.marginSales,
      cogs: row.cogs,
      discardDollars: 0,
      scrapDollars: 0,
    });
  }
  for (const row of wasteSplit) {
    const current = merged.get(row.id) ?? {
      id: row.id,
      label: row.label,
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 0,
      scrapDollars: 0,
    };
    current.discardDollars = row.discardDollars;
    current.scrapDollars = row.scrapDollars;
    if (!merged.has(row.id)) merged.set(row.id, current);
  }
  const out: DepartmentStatsRow[] = [];
  for (const id of DEPARTMENT_ORDER) {
    const row = merged.get(id) ?? {
      id,
      label: labelFor(id, id),
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 0,
      scrapDollars: 0,
    };
    out.push(row);
    merged.delete(id);
  }
  const rest = [...merged.values()].filter(
    (row) =>
      row.sales !== 0 ||
      row.marginSales !== 0 ||
      row.cogs !== 0 ||
      row.discardDollars !== 0 ||
      row.scrapDollars !== 0
  );
  rest.sort((a, b) => a.label.localeCompare(b.label));
  out.push(...rest);
  return out;
}

export type DepartmentProfitability = {
  id: string;
  label: string;
  sales: number;
  salesSharePct: number | null;
  grossProfit: number;
  marginPct: number | null;
  discardCost: number;
  scrapCost: number;
  wasteCost: number;
  wastePct: number | null;
  afterWasteProfit: number;
  afterWasteMarginPct: number | null;
};

export function departmentProfitability(
  row: DepartmentStatsRow,
  storeSales: number
): DepartmentProfitability {
  const grossProfit = round2(row.marginSales - row.cogs);
  const discardCost = round2(row.discardDollars);
  const scrapCost = round2(row.scrapDollars);
  const wasteCost = round2(discardCost + scrapCost);
  const afterWasteProfit = round2(grossProfit - wasteCost);
  const sales = row.sales;
  return {
    id: row.id,
    label: row.label,
    sales,
    salesSharePct: pctOf(sales, storeSales),
    grossProfit,
    marginPct: pctOf(grossProfit, sales),
    discardCost,
    scrapCost,
    wasteCost,
    wastePct: pctOf(wasteCost, sales),
    afterWasteProfit,
    afterWasteMarginPct: pctOf(afterWasteProfit, sales),
  };
}

export type StoreProfitability = {
  /** Sum of department cogs, same rows as grossProfit. null when sales/departments are unavailable. */
  cogs?: number | null;
  grossProfit: number | null;
  discardCost: number | null;
  scrapCost: number | null;
  knownWasteCost: number | null;
  countVarianceNet: number | null;
  grossCountLoss: number | null;
  grossCountGain: number | null;
  netCountLoss: number | null;
  totalShrinkCost: number | null;
  grossProfitAfterShrink: number | null;
  adjustedGrossMarginPct: number | null;
  shrinkMode: 'live' | 'pilot';
  shrinkPct: number | null;
  shrinkBasisLabel: string;
  recoveryRatePct: number | null;
  costCoveragePct: number | null;
};

export function storeProfitability(input: {
  sales: number | null;
  departments: DepartmentStatsRow[] | null | undefined;
  knownWasteCost: number | null;
  countLossDollars: number | null;
  countGainDollars: number | null;
  stockHandled: number | null;
  rescuedTotal: number | null;
}): StoreProfitability {
  const { sales, departments, knownWasteCost, countLossDollars, countGainDollars, stockHandled, rescuedTotal } =
    input;
  const shrinkMode = sales != null && sales >= PILOT_SALES_THRESHOLD ? 'live' : 'pilot';
  const shrinkBasisLabel =
    shrinkMode === 'live' ? '% of sales' : '% of stock handled (sales < $1k)';

  if (sales == null || departments == null || departments === undefined) {
    return {
      cogs: null,
      grossProfit: null,
      discardCost: null,
      scrapCost: null,
      knownWasteCost,
      countVarianceNet:
        countLossDollars == null || countGainDollars == null
          ? null
          : round2(countGainDollars - countLossDollars),
      grossCountLoss: countLossDollars,
      grossCountGain: countGainDollars,
      netCountLoss:
        countLossDollars == null || countGainDollars == null
          ? null
          : round2(Math.max(0, -(countGainDollars - countLossDollars))),
      totalShrinkCost: null,
      grossProfitAfterShrink: null,
      adjustedGrossMarginPct: null,
      shrinkMode,
      shrinkPct: null,
      shrinkBasisLabel,
      recoveryRatePct:
        knownWasteCost != null && rescuedTotal != null && knownWasteCost + rescuedTotal > 0
          ? round2((rescuedTotal / (knownWasteCost + rescuedTotal)) * 100)
          : null,
      costCoveragePct: null,
    };
  }

  let grossProfit = 0;
  let cogsSum = 0;
  let marginSalesSum = 0;
  let discardCost = 0;
  let scrapCost = 0;
  for (const row of departments) {
    grossProfit += row.marginSales - row.cogs;
    cogsSum += row.cogs;
    marginSalesSum += row.marginSales;
    discardCost += row.discardDollars;
    scrapCost += row.scrapDollars;
  }
  grossProfit = round2(grossProfit);
  const cogs = round2(cogsSum);
  discardCost = round2(discardCost);
  scrapCost = round2(scrapCost);

  const countVarianceNet =
    countLossDollars == null || countGainDollars == null
      ? null
      : round2(countGainDollars - countLossDollars);
  const netCountLoss =
    countVarianceNet == null ? null : round2(Math.max(0, -countVarianceNet));
  const totalShrinkCost =
    knownWasteCost == null || netCountLoss == null ? null : round2(knownWasteCost + netCountLoss);
  const grossProfitAfterShrink =
    knownWasteCost == null || countVarianceNet == null
      ? null
      : round2(grossProfit - knownWasteCost + countVarianceNet);
  const adjustedGrossMarginPct =
    grossProfitAfterShrink == null || !(sales > 0) ? null : pctOf(grossProfitAfterShrink, sales);
  let shrinkPct: number | null = null;
  if (totalShrinkCost != null) {
    if (shrinkMode === 'live' && sales > 0) {
      shrinkPct = pctOf(totalShrinkCost, sales);
    } else if (shrinkMode === 'pilot' && stockHandled != null && stockHandled > 0) {
      shrinkPct = pctOf(totalShrinkCost, stockHandled);
    }
  }
  const recoveryRatePct =
    knownWasteCost != null && rescuedTotal != null && knownWasteCost + rescuedTotal > 0
      ? round2((rescuedTotal / (knownWasteCost + rescuedTotal)) * 100)
      : null;
  const costCoveragePct = sales > 0 ? pctOf(marginSalesSum, sales) : null;

  return {
    cogs,
    grossProfit,
    discardCost,
    scrapCost,
    knownWasteCost,
    countVarianceNet,
    grossCountLoss: countLossDollars,
    grossCountGain: countGainDollars,
    netCountLoss,
    totalShrinkCost,
    grossProfitAfterShrink,
    adjustedGrossMarginPct,
    shrinkMode,
    shrinkPct,
    shrinkBasisLabel,
    recoveryRatePct,
    costCoveragePct,
  };
}