import type { DepartmentProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import type { StoreProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import { torontoYmd } from '@/lib/domains/stats/storeTime';

export const STATS_REPORT_FOOTNOTE =
  'Gross profit after shrink = Gross profit − Known waste + Net count variance. It excludes labour, rent, utilities and card fees, so it is not net profit. Rescued is a memo and is never added to profit. Scrap buckets are counted in Kitchen. Accounting review support only, not CPA/legal advice.';

type MetricCell = { usd: number | null; pct: number | null; note?: string };

export type StatsReportStoreRow = {
  label: string;
  usd: number | null;
  pct: number | null;
  basisNote?: string;
  pilot?: boolean;
  memo?: boolean;
};

export type StatsReportDepartmentRow = {
  label: string;
  sales: MetricCell;
  salesShare: MetricCell;
  grossProfit: MetricCell;
  margin: MetricCell;
  discard: MetricCell;
  scrap: MetricCell;
  knownWaste: MetricCell;
  wastePct: MetricCell;
  afterWasteProfit: MetricCell;
  afterWasteMargin: MetricCell;
};

export type StatsReportModel = {
  storeName: string;
  periodLabel: string;
  printedAtLabel: string;
  storeRows: StatsReportStoreRow[];
  departments: StatsReportDepartmentRow[];
  footnote: string;
  fileSlug: string;
};

function slugPeriod(periodLabel: string): string {
  return periodLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function csvEscape(value: string): string {
  const needsQuote = /[",\r\n]/.test(value);
  let cell = value;
  if (/^[=+\-@\t\r\n]/.test(cell)) cell = `'${cell}`;
  if (needsQuote) return `"${cell.replace(/"/g, '""')}"`;
  return cell;
}

function csvCell(value: string | number | null | undefined): string {
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '';
  if (typeof value === 'number') return String(value);
  return csvEscape(value);
}

function numCell(n: number | null): string | number {
  if (n == null || !Number.isFinite(n)) return '';
  return n;
}

export function buildStatsReportModel(input: {
  storeName: string;
  periodLabel: string;
  printedAtLabel: string;
  profitability: StoreProfitability;
  departments: DepartmentProfitability[];
  inventoryValue: number | null;
  wastePctStockHandled: number | null;
  unexplainedLoss: number | null;
  rescued: number | null;
  sales: number | null;
}): StatsReportModel {
  const { profitability: p, sales } = input;
  const pct = (value: number | null) =>
    sales != null && sales > 0 && value != null ? (value / sales) * 100 : null;

  const storeRows: StatsReportStoreRow[] = [
    { label: 'Net sales', usd: sales, pct: sales != null && sales > 0 ? 100 : null },
    { label: 'Gross profit (before shrink)', usd: p.grossProfit, pct: pct(p.grossProfit) },
    { label: 'Product discard (at cost)', usd: p.discardCost, pct: pct(p.discardCost) },
    { label: 'Scrap buckets (at cost)', usd: p.scrapCost, pct: pct(p.scrapCost) },
    { label: 'Known waste (total)', usd: p.knownWasteCost, pct: pct(p.knownWasteCost) },
    {
      label: 'Count variance (net)',
      usd: p.countVarianceNet,
      pct: pct(p.countVarianceNet),
    },
    { label: 'Gross count loss', usd: p.grossCountLoss, pct: pct(p.grossCountLoss) },
    { label: 'Gross count gain', usd: p.grossCountGain, pct: pct(p.grossCountGain) },
    { label: 'Net count loss (used in shrink)', usd: p.netCountLoss, pct: pct(p.netCountLoss) },
    {
      label: 'Total shrink',
      usd: p.totalShrinkCost,
      pct: p.shrinkPct,
      basisNote: p.shrinkBasisLabel,
      pilot: p.shrinkMode === 'pilot',
    },
    {
      label: 'Gross profit after shrink',
      usd: p.grossProfitAfterShrink,
      pct: p.adjustedGrossMarginPct,
    },
    {
      label: 'Unexplained loss (last count)',
      usd: input.unexplainedLoss,
      pct: pct(input.unexplainedLoss),
      memo: true,
    },
    {
      label: 'Inventory value (on hand now)',
      usd: input.inventoryValue,
      pct: null,
      memo: true,
    },
    {
      label: 'Rescued',
      usd: input.rescued,
      pct: null,
      memo: true,
      basisNote: 'OUTSIDE P&L',
    },
    {
      label: 'Recovery rate',
      usd: null,
      pct: p.recoveryRatePct,
      memo: true,
    },
  ];

  const departments: StatsReportDepartmentRow[] = input.departments.map((d) => ({
    label: d.label,
    sales: { usd: d.sales, pct: null },
    salesShare: { usd: null, pct: d.salesSharePct },
    grossProfit: { usd: d.grossProfit, pct: pct(d.grossProfit) },
    margin: { usd: null, pct: d.marginPct },
    discard: { usd: d.discardCost, pct: d.sales > 0 ? (d.discardCost / d.sales) * 100 : null },
    scrap: { usd: d.scrapCost, pct: d.sales > 0 ? (d.scrapCost / d.sales) * 100 : null },
    knownWaste: { usd: d.wasteCost, pct: d.wastePct },
    wastePct: { usd: null, pct: d.wastePct },
    afterWasteProfit: { usd: d.afterWasteProfit, pct: null },
    afterWasteMargin: { usd: null, pct: d.afterWasteMarginPct },
  }));

  return {
    storeName: input.storeName,
    periodLabel: input.periodLabel,
    printedAtLabel: input.printedAtLabel,
    storeRows,
    departments,
    footnote: STATS_REPORT_FOOTNOTE,
    fileSlug: slugPeriod(input.periodLabel),
  };
}

export function statsReportFileDate(now: Date): string {
  return torontoYmd(now);
}

export function statsReportFileName(periodLabel: string, isoDate: string): string {
  const slug = slugPeriod(periodLabel);
  return `freshloop-stats-${slug}-${isoDate}.csv`;
}

export function buildStatsReportCsv(model: StatsReportModel): string {
  const lines: string[] = [];
  const crlf = (row: (string | number)[]) => row.map(csvCell).join(',');
  lines.push(crlf(['Report', 'FreshLoop stats']));
  lines.push(crlf(['Store', model.storeName]));
  lines.push(crlf(['Period', model.periodLabel]));
  lines.push(crlf(['Printed', model.printedAtLabel]));
  lines.push('');
  lines.push(crlf(['Store summary']));
  lines.push(crlf(['Metric', 'Amount (CAD)', '% of sales', 'Basis / note']));
  lines.push('');
  for (const row of model.storeRows) {
    const note = [row.basisNote, row.pilot ? 'PILOT' : null, row.memo ? 'MEMO' : null]
      .filter(Boolean)
      .join(' · ');
    lines.push(
      crlf([row.label, numCell(row.usd), row.pct != null ? numCell(Number(row.pct.toFixed(1))) : '', note])
    );
  }
  lines.push('');
  lines.push(crlf(['Stats by department']));
  lines.push(
    crlf([
      'Department',
      'Sales',
      'Sales share %',
      'Gross profit',
      'Margin %',
      'Product discard',
      'Scrap buckets',
      'Known waste',
      'Waste % of sales',
      'After-waste profit',
      'After-waste margin %',
    ])
  );
  lines.push('');
  let totalSales = 0;
  let totalGross = 0;
  let totalDiscard = 0;
  let totalScrap = 0;
  let totalWaste = 0;
  let totalAfter = 0;
  for (const d of model.departments) {
    totalSales += d.sales.usd ?? 0;
    totalGross += d.grossProfit.usd ?? 0;
    totalDiscard += d.discard.usd ?? 0;
    totalScrap += d.scrap.usd ?? 0;
    totalWaste += d.knownWaste.usd ?? 0;
    totalAfter += d.afterWasteProfit.usd ?? 0;
    lines.push(
      crlf([
        d.label,
        numCell(d.sales.usd),
        numCell(d.salesShare.pct),
        numCell(d.grossProfit.usd),
        numCell(d.margin.pct),
        numCell(d.discard.usd),
        numCell(d.scrap.usd),
        numCell(d.knownWaste.usd),
        numCell(d.wastePct.pct),
        numCell(d.afterWasteProfit.usd),
        numCell(d.afterWasteMargin.pct),
      ])
    );
  }
  lines.push(
    crlf([
      'Store total',
      numCell(totalSales),
      '',
      numCell(totalGross),
      '',
      numCell(totalDiscard),
      numCell(totalScrap),
      numCell(totalWaste),
      '',
      numCell(totalAfter),
      '',
    ])
  );
  return lines.join('\r\n');
}

export function buildStatsReportMail(model: StatsReportModel): {
  subject: string;
  headerLines: string[];
  lineEntries: string[];
} {
  const store = model.storeName;
  const subject = `FreshLoop stats — ${model.periodLabel} — ${store}`;
  const netSales = model.storeRows.find((r) => r.label === 'Net sales');
  const gp = model.storeRows.find((r) => r.label === 'Gross profit (before shrink)');
  const discard = model.storeRows.find((r) => r.label === 'Product discard (at cost)');
  const scrap = model.storeRows.find((r) => r.label === 'Scrap buckets (at cost)');
  const known = model.storeRows.find((r) => r.label === 'Known waste (total)');
  const shrink = model.storeRows.find((r) => r.label === 'Total shrink');
  const agp = model.storeRows.find((r) => r.label === 'Gross profit after shrink');
  const rescued = model.storeRows.find((r) => r.label === 'Rescued');
  const recovery = model.storeRows.find((r) => r.label === 'Recovery rate');
  const headerLines = [
    store,
    model.periodLabel,
    `Printed ${model.printedAtLabel}`,
    `Sales ${formatStatsMoney(netSales?.usd ?? null)}`,
    `Gross profit ${formatStatsMoney(gp?.usd ?? null)}`,
    `Product discard ${formatStatsMoney(discard?.usd ?? null)} · Scrap ${formatStatsMoney(scrap?.usd ?? null)} · Known waste ${formatStatsMoney(known?.usd ?? null)}`,
    `Total shrink ${formatStatsMoney(shrink?.usd ?? null)}${shrink?.pilot ? ' (PILOT)' : ''} · ${shrink?.basisNote ?? ''}`,
    `Gross profit after shrink ${formatStatsMoney(agp?.usd ?? null)}`,
    `Rescued ${formatStatsMoney(rescued?.usd ?? null)} (memo) · Recovery ${formatStatsPct(recovery?.pct ?? null)}`,
  ].slice(0, 14);
  const lineEntries = model.departments.map(
    (d) =>
      `${d.label} · Sales ${formatStatsMoney(d.sales.usd)} · Margin ${formatStatsPct(d.margin.pct)} · Discard ${formatStatsMoney(d.discard.usd)} · Scrap ${formatStatsMoney(d.scrap.usd)} · After waste ${formatStatsMoney(d.afterWasteProfit.usd)}`
  );
  lineEntries.push('Full tables: use Print / PDF or CSV');
  return { subject, headerLines, lineEntries };
}