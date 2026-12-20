import type { DepartmentProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { formatStatsMoney, formatStatsPct, pctOfSales } from '@/lib/domains/stats/adminStatsProfitability';

export const STORE_TOTAL_DEPARTMENT_ID = 'store-total';
export type DepartmentListUnit = 'usd' | 'pct';

const round2 = (v: number) => Number(v.toFixed(2));

export function storeTotalProfitability(
  rows: ReadonlyArray<DepartmentProfitability>,
  storeSales: number
): DepartmentProfitability {
  if (rows.length === 0) {
    return {
      id: STORE_TOTAL_DEPARTMENT_ID,
      label: 'Store total',
      sales: 0,
      salesSharePct: null,
      grossProfit: 0,
      marginPct: null,
      discardCost: 0,
      scrapCost: 0,
      wasteCost: 0,
      wastePct: null,
      afterWasteProfit: 0,
      afterWasteMarginPct: null,
    };
  }
  const sales = round2(rows.reduce((sum, row) => sum + row.sales, 0));
  const grossProfit = round2(rows.reduce((sum, row) => sum + row.grossProfit, 0));
  const discardCost = round2(rows.reduce((sum, row) => sum + row.discardCost, 0));
  const scrapCost = round2(rows.reduce((sum, row) => sum + row.scrapCost, 0));
  const wasteCost = round2(discardCost + scrapCost);
  const afterWasteProfit = round2(grossProfit - wasteCost);
  return {
    id: STORE_TOTAL_DEPARTMENT_ID,
    label: 'Store total',
    sales,
    salesSharePct: storeSales > 0 ? 100 : null,
    grossProfit,
    marginPct: pctOfSales(sales, grossProfit),
    discardCost,
    scrapCost,
    wasteCost,
    wastePct: pctOfSales(sales, wasteCost),
    afterWasteProfit,
    afterWasteMarginPct: pctOfSales(sales, afterWasteProfit),
  };
}

export function departmentListHeadline(
  row: DepartmentProfitability,
  unit: DepartmentListUnit,
  salesAvailable: boolean
): string {
  if (!salesAvailable) return '—';
  return unit === 'usd' ? formatStatsMoney(row.afterWasteProfit) : formatStatsPct(row.afterWasteMarginPct);
}

export function departmentListSubtitle(
  row: DepartmentProfitability,
  unit: DepartmentListUnit,
  salesAvailable: boolean
): string {
  const parts: string[] = [];
  if (salesAvailable && row.sales !== 0) {
    const value =
      unit === 'usd' ? formatStatsMoney(row.sales) : formatStatsPct(row.salesSharePct);
    parts.push(`Sales ${value}`);
  }
  if (row.wasteCost !== 0 || row.discardCost !== 0 || row.scrapCost !== 0) {
    const label = row.discardCost === 0 && row.scrapCost > 0 ? 'Scrap' : 'Waste';
    const value = unit === 'usd' ? formatStatsMoney(row.wasteCost) : formatStatsPct(row.wastePct);
    parts.push(`${label} ${value}`);
  }
  if (parts.length === 0) return 'No sales or waste';
  return parts.join(' · ');
}

export type DepartmentModalModel = {
  id: string;
  title: string;
  eyebrow: 'DEPARTMENT STATS';
  subtitle: string;
  salesUsd: string;
  salesSub: string;
  marginPct: string;
  marginSub: string;
  knownWaste: { usd: string; pct: string };
  discard: { usd: string; pct: string };
  scrap: { usd: string; pct: string };
  afterWaste: { usd: string; pct: string };
};

export function departmentModalModel(input: {
  row: DepartmentProfitability;
  periodLabel: string;
  salesAvailable: boolean;
}): DepartmentModalModel {
  const { row, periodLabel, salesAvailable } = input;
  const subtitle =
    salesAvailable && row.salesSharePct != null
      ? `${periodLabel} · ${formatStatsPct(row.salesSharePct)} of store sales`
      : periodLabel;
  return {
    id: row.id,
    title: row.label,
    eyebrow: 'DEPARTMENT STATS',
    subtitle,
    salesUsd: salesAvailable ? formatStatsMoney(row.sales) : '—',
    salesSub:
      salesAvailable && row.salesSharePct != null
        ? `${formatStatsPct(row.salesSharePct)} of store`
        : '—',
    marginPct: salesAvailable ? formatStatsPct(row.marginPct) : '—',
    marginSub: salesAvailable ? `${formatStatsMoney(row.grossProfit)} gross profit` : '—',
    knownWaste: {
      usd: formatStatsMoney(row.wasteCost),
      pct: salesAvailable ? formatStatsPct(row.wastePct) : '—',
    },
    discard: {
      usd: formatStatsMoney(row.discardCost),
      pct: salesAvailable ? formatStatsPct(pctOfSales(row.sales, row.discardCost)) : '—',
    },
    scrap: {
      usd: formatStatsMoney(row.scrapCost),
      pct: salesAvailable ? formatStatsPct(pctOfSales(row.sales, row.scrapCost)) : '—',
    },
    afterWaste: {
      usd: salesAvailable ? formatStatsMoney(row.afterWasteProfit) : '—',
      pct: salesAvailable ? formatStatsPct(row.afterWasteMarginPct) : '—',
    },
  };
}