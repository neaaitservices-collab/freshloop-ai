import type { DepartmentProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import type { StoreProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import { torontoYmd } from '@/lib/domains/stats/storeTime';

export const STATS_REPORT_FOOTNOTE =
  'Gross profit after shrink = Gross profit − Known waste + Net count variance. It excludes labour, rent, utilities and card fees, so it is not net profit. Scrap buckets are counted in Kitchen. Accounting review support only, not CPA/legal advice.';

type MetricCell = { usd: number | null; pct: number | null; note?: string };

export type StatsReportSection = 'pnl' | 'balance' | 'memo';

export const STATS_REPORT_DEPARTMENT_NOTE =
  'After waste = gross profit − discard − scrap. Excludes count variance.';

export type StatsReportPrintPnlRow = {
  key:
    | 'netSales'
    | 'cogs'
    | 'grossProfit'
    | 'shrink'
    | 'productDiscard'
    | 'scrapBuckets'
    | 'netCountLoss'
    | 'grossProfitAfterShrink';
  label: string;
  usd: number | null;
  pct: number | null;
  subLine?: string;
  emphasis?: 'subtotal' | 'total';
  pilot?: boolean;
};

export type StatsReportBalanceItem = {
  key: 'inventory' | 'unexplained';
  label: string;
  usd: number | null;
  caption: string;
};

export type StatsReportStoreRow = {
  label: string;
  usd: number | null;
  pct: number | null;
  basisNote?: string;
  pilot?: boolean;
  memo?: boolean;
  section?: StatsReportSection;
  stockHandledPct?: number | null;
  subLine?: string;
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

function csvPctCell(pct: number | null): string | number {
  return pct != null ? numCell(Number(pct.toFixed(1))) : '';
}

const CSV_PNL_SKIP_LABELS = new Set([
  'Product discard (at cost)',
  'Scrap buckets (at cost)',
  'Known waste (total)',
  'Count variance (net)',
  'Gross count loss',
  'Gross count gain',
  'Net count loss (used in shrink)',
  'Total shrink',
]);

function findStoreRow(model: StatsReportModel, label: string): StatsReportStoreRow | undefined {
  return model.storeRows.find((r) => r.label === label);
}

export function statsReportRowsBySection(
  model: StatsReportModel,
  section: StatsReportSection
): StatsReportStoreRow[] {
  return model.storeRows.filter((row) => (row.section ?? 'pnl') === section);
}

export function statsReportPrintPnlRows(model: StatsReportModel): StatsReportPrintPnlRow[] {
  const pick = (label: string) => findStoreRow(model, label);
  const netSales = pick('Net sales');
  const cogsRow = pick('Cost of goods sold (COGS)');
  const gp = pick('Gross profit (before shrink)');
  const discard = pick('Product discard (at cost)');
  const scrap = pick('Scrap buckets (at cost)');
  const loss = pick('Gross count loss');
  const gain = pick('Gross count gain');
  const netCountLoss = pick('Net count loss (used in shrink)');
  const shrink = pick('Total shrink');
  const gpAfter = pick('Gross profit after shrink');

  let shrinkSub = 'Discarded items + scraps + count loss';
  if (shrink?.stockHandledPct != null) {
    shrinkSub += ` · ${formatStatsPct(shrink.stockHandledPct)} of stock handled (pilot mode, sales < $1,000)`;
  }

  let netCountLossSub: string | undefined;
  if (loss?.usd != null && gain?.usd != null) {
    netCountLossSub = `Count loss ${formatStatsMoney(loss.usd)} · Count gain ${formatStatsMoney(gain.usd)}`;
  }

  return [
    {
      key: 'netSales',
      label: 'Net sales',
      usd: netSales?.usd ?? null,
      pct: netSales?.pct ?? null,
    },
    {
      key: 'cogs',
      label: 'Cost of goods sold (COGS)',
      usd: cogsRow?.usd ?? null,
      pct: cogsRow?.pct ?? null,
      subLine: cogsRow?.subLine,
    },
    {
      key: 'grossProfit',
      label: 'Gross profit (before shrink)',
      usd: gp?.usd ?? null,
      pct: gp?.pct ?? null,
      emphasis: 'subtotal',
    },
    {
      key: 'shrink',
      label: 'Shrink',
      usd: shrink?.usd ?? null,
      pct: shrink?.pct ?? null,
      pilot: shrink?.pilot,
      subLine: shrinkSub,
    },
    {
      key: 'productDiscard',
      label: 'Product discard',
      usd: discard?.usd ?? null,
      pct: discard?.pct ?? null,
    },
    {
      key: 'scrapBuckets',
      label: 'Scrap buckets',
      usd: scrap?.usd ?? null,
      pct: scrap?.pct ?? null,
    },
    {
      key: 'netCountLoss',
      label: 'Net count loss',
      usd: netCountLoss?.usd ?? null,
      pct: netCountLoss?.pct ?? null,
      subLine: netCountLossSub,
    },
    {
      key: 'grossProfitAfterShrink',
      label: 'Gross profit after shrink',
      usd: gpAfter?.usd ?? null,
      pct: gpAfter?.pct ?? null,
      emphasis: 'total',
    },
  ];
}

export function statsReportBalanceMemoItems(model: StatsReportModel): StatsReportBalanceItem[] {
  const unexplained = findStoreRow(model, 'Unexplained loss (last count)');
  const inventory = findStoreRow(model, 'Inventory value (on hand now)');

  const unexplainedCaption =
    unexplained?.pct != null
      ? `${formatStatsPct(unexplained.pct)} of sales · audit note`
      : 'audit note';

  return [
    {
      key: 'inventory',
      label: 'Inventory on hand',
      usd: inventory?.usd ?? null,
      caption: 'Current stock value · outside P&L',
    },
    {
      key: 'unexplained',
      label: 'Unexplained loss (last count)',
      usd: unexplained?.usd ?? null,
      caption: unexplainedCaption,
    },
  ];
}

export function statsReportDepartmentTotal(model: StatsReportModel): StatsReportDepartmentRow {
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
  }
  totalSales = Number(totalSales.toFixed(2));
  totalGross = Number(totalGross.toFixed(2));
  totalDiscard = Number(totalDiscard.toFixed(2));
  totalScrap = Number(totalScrap.toFixed(2));
  totalWaste = Number(totalWaste.toFixed(2));
  totalAfter = Number(totalAfter.toFixed(2));

  const marginPct = totalSales > 0 ? Number(((totalGross / totalSales) * 100).toFixed(2)) : null;
  const wastePct = totalSales > 0 ? Number(((totalWaste / totalSales) * 100).toFixed(2)) : null;
  const afterMarginPct = totalSales > 0 ? Number(((totalAfter / totalSales) * 100).toFixed(2)) : null;

  return {
    label: 'Store total',
    sales: { usd: totalSales, pct: null },
    salesShare: { usd: null, pct: totalSales > 0 ? 100 : null },
    grossProfit: { usd: totalGross, pct: marginPct },
    margin: { usd: null, pct: marginPct },
    discard: { usd: totalDiscard, pct: null },
    scrap: { usd: totalScrap, pct: null },
    knownWaste: { usd: totalWaste, pct: wastePct },
    wastePct: { usd: null, pct: wastePct },
    afterWasteProfit: { usd: totalAfter, pct: null },
    afterWasteMargin: { usd: null, pct: afterMarginPct },
  };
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

  const cogsSubLine =
    p.costCoveragePct != null && p.costCoveragePct < 99.95
      ? `Cost data covers ${formatStatsPct(p.costCoveragePct)} of sales · gross profit uses covered sales only`
      : undefined;

  const storeRows: StatsReportStoreRow[] = [
    { label: 'Net sales', usd: sales, pct: sales != null && sales > 0 ? 100 : null, section: 'pnl' },
    {
      label: 'Cost of goods sold (COGS)',
      usd: p.cogs ?? null,
      pct: pct(p.cogs ?? null),
      subLine: cogsSubLine,
      section: 'pnl',
    },
    {
      label: 'Gross profit (before shrink)',
      usd: p.grossProfit,
      pct: pct(p.grossProfit),
      section: 'pnl',
    },
    {
      label: 'Product discard (at cost)',
      usd: p.discardCost,
      pct: pct(p.discardCost),
      section: 'pnl',
    },
    {
      label: 'Scrap buckets (at cost)',
      usd: p.scrapCost,
      pct: pct(p.scrapCost),
      section: 'pnl',
    },
    {
      label: 'Known waste (total)',
      usd: p.knownWasteCost,
      pct: pct(p.knownWasteCost),
      section: 'pnl',
    },
    {
      label: 'Count variance (net)',
      usd: p.countVarianceNet,
      pct: pct(p.countVarianceNet),
      section: 'pnl',
    },
    {
      label: 'Gross count loss',
      usd: p.grossCountLoss,
      pct: pct(p.grossCountLoss),
      section: 'pnl',
    },
    {
      label: 'Gross count gain',
      usd: p.grossCountGain,
      pct: pct(p.grossCountGain),
      section: 'pnl',
    },
    {
      label: 'Net count loss (used in shrink)',
      usd: p.netCountLoss,
      pct: pct(p.netCountLoss),
      section: 'pnl',
    },
    {
      label: 'Total shrink',
      usd: p.totalShrinkCost,
      pct: pct(p.totalShrinkCost),
      stockHandledPct: p.shrinkMode === 'pilot' ? p.shrinkPct : null,
      basisNote: p.shrinkBasisLabel,
      pilot: p.shrinkMode === 'pilot',
      section: 'pnl',
    },
    {
      label: 'Gross profit after shrink',
      usd: p.grossProfitAfterShrink,
      pct: pct(p.grossProfitAfterShrink),
      section: 'pnl',
    },
    {
      label: 'Unexplained loss (last count)',
      usd: input.unexplainedLoss,
      pct: pct(input.unexplainedLoss),
      section: 'balance',
    },
    {
      label: 'Inventory value (on hand now)',
      usd: input.inventoryValue,
      pct: null,
      section: 'balance',
    },
    {
      label: 'Rescued',
      usd: input.rescued,
      pct: null,
      memo: true,
      basisNote: 'OUTSIDE P&L',
      section: 'memo',
    },
    {
      label: 'Recovery rate',
      usd: null,
      pct: p.recoveryRatePct,
      memo: true,
      basisNote: 'of known waste + rescued',
      section: 'memo',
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
  const printPnlRows = statsReportPrintPnlRows(model);
  const shrinkPrintRow = printPnlRows.find((row) => row.key === 'shrink');
  const emitPrintPnlRow = (row: (typeof printPnlRows)[number]) => {
    const storeMatch =
      row.key === 'shrink'
        ? findStoreRow(model, 'Total shrink')
        : row.key === 'productDiscard'
          ? findStoreRow(model, 'Product discard (at cost)')
          : row.key === 'scrapBuckets'
            ? findStoreRow(model, 'Scrap buckets (at cost)')
            : row.key === 'netCountLoss'
              ? findStoreRow(model, 'Net count loss (used in shrink)')
              : findStoreRow(model, row.label);
    const noteParts = [
      storeMatch?.basisNote,
      row.pilot || storeMatch?.pilot ? 'PILOT' : null,
      storeMatch?.memo ? 'MEMO' : null,
      row.key === 'netCountLoss' ? row.subLine ?? null : null,
    ];
    const note = noteParts.filter(Boolean).join(' · ');
    lines.push(
      crlf([row.label, numCell(row.usd), row.pct != null ? numCell(Number(row.pct.toFixed(1))) : '', note])
    );
  };

  for (const row of statsReportRowsBySection(model, 'pnl')) {
    if (CSV_PNL_SKIP_LABELS.has(row.label)) continue;
    if (row.label === 'Gross profit (before shrink)') {
      const noteParts = [row.basisNote, row.pilot ? 'PILOT' : null, row.memo ? 'MEMO' : null];
      const note = noteParts.filter(Boolean).join(' · ');
      lines.push(
        crlf([row.label, numCell(row.usd), row.pct != null ? numCell(Number(row.pct.toFixed(1))) : '', note])
      );
      for (const printRow of printPnlRows) {
        if (
          printRow.key === 'shrink' ||
          printRow.key === 'productDiscard' ||
          printRow.key === 'scrapBuckets' ||
          printRow.key === 'netCountLoss'
        ) {
          emitPrintPnlRow(printRow);
        }
      }
      continue;
    }
    if (row.label === 'Gross profit after shrink') {
      const noteParts = [row.basisNote, row.pilot ? 'PILOT' : null, row.memo ? 'MEMO' : null];
      const note = noteParts.filter(Boolean).join(' · ');
      lines.push(
        crlf([row.label, numCell(row.usd), row.pct != null ? numCell(Number(row.pct.toFixed(1))) : '', note])
      );
      continue;
    }
    const noteParts = [row.basisNote, row.pilot ? 'PILOT' : null, row.memo ? 'MEMO' : null];
    const note = noteParts.filter(Boolean).join(' · ');
    lines.push(
      crlf([row.label, numCell(row.usd), row.pct != null ? numCell(Number(row.pct.toFixed(1))) : '', note])
    );
  }
  if (!model.storeRows.some((row) => row.label === 'Gross profit (before shrink)') && shrinkPrintRow) {
    for (const printRow of printPnlRows) {
      if (
        printRow.key === 'shrink' ||
        printRow.key === 'productDiscard' ||
        printRow.key === 'scrapBuckets' ||
        printRow.key === 'netCountLoss'
      ) {
        emitPrintPnlRow(printRow);
      }
    }
  }
  const shrinkPilotRow = model.storeRows.find((r) => r.label === 'Total shrink');
  if (shrinkPilotRow?.stockHandledPct != null) {
    lines.push('');
    lines.push(crlf(['Shrink basis (% of stock handled)']));
    lines.push(crlf(['Metric', 'Value', 'Basis']));
    lines.push(
      crlf([
        'Total shrink % of stock handled',
        numCell(Number(shrinkPilotRow.stockHandledPct.toFixed(1))),
        '% of stock handled',
      ])
    );
  }
  lines.push('');
  lines.push(crlf(['Balance & Audit Notes (outside P&L)']));
  lines.push(crlf(['Metric', 'Amount (CAD)', '% of sales', 'Basis / note']));
  lines.push('');
  for (const row of statsReportRowsBySection(model, 'balance')) {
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
  for (const d of model.departments) {
    lines.push(
      crlf([
        d.label,
        numCell(d.sales.usd),
        csvPctCell(d.salesShare.pct),
        numCell(d.grossProfit.usd),
        csvPctCell(d.margin.pct),
        numCell(d.discard.usd),
        numCell(d.scrap.usd),
        numCell(d.knownWaste.usd),
        csvPctCell(d.wastePct.pct),
        numCell(d.afterWasteProfit.usd),
        csvPctCell(d.afterWasteMargin.pct),
      ])
    );
  }
  const storeTotal = statsReportDepartmentTotal(model);
  lines.push(
    crlf([
      storeTotal.label,
      numCell(storeTotal.sales.usd),
      csvPctCell(storeTotal.salesShare.pct),
      numCell(storeTotal.grossProfit.usd),
      csvPctCell(storeTotal.margin.pct),
      numCell(storeTotal.discard.usd),
      numCell(storeTotal.scrap.usd),
      numCell(storeTotal.knownWaste.usd),
      csvPctCell(storeTotal.wastePct.pct),
      numCell(storeTotal.afterWasteProfit.usd),
      csvPctCell(storeTotal.afterWasteMargin.pct),
    ])
  );
  lines.push(crlf(['Note', STATS_REPORT_DEPARTMENT_NOTE]));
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
  const shrink = model.storeRows.find((r) => r.label === 'Total shrink');
  const agp = model.storeRows.find((r) => r.label === 'Gross profit after shrink');
  const netCountLoss = model.storeRows.find((r) => r.label === 'Net count loss (used in shrink)');
  const countLoss = model.storeRows.find((r) => r.label === 'Gross count loss');
  const countGain = model.storeRows.find((r) => r.label === 'Gross count gain');
  const countDetail =
    countLoss?.usd != null && countGain?.usd != null
      ? ` · Count loss ${formatStatsMoney(countLoss.usd)} · Count gain ${formatStatsMoney(countGain.usd)}`
      : '';
  const headerLines = [
    store,
    model.periodLabel,
    `Printed ${model.printedAtLabel}`,
    `Sales ${formatStatsMoney(netSales?.usd ?? null)}`,
    `Gross profit ${formatStatsMoney(gp?.usd ?? null)}`,
    `Shrink ${formatStatsMoney(shrink?.usd ?? null)}${shrink?.pilot ? ' (PILOT)' : ''} · ${shrink?.basisNote ?? ''}`,
    `Product discard ${formatStatsMoney(discard?.usd ?? null)} · Scrap buckets ${formatStatsMoney(scrap?.usd ?? null)}`,
    `Net count loss ${formatStatsMoney(netCountLoss?.usd ?? null)}${countDetail}`,
    `Gross profit after shrink ${formatStatsMoney(agp?.usd ?? null)}`,
  ].slice(0, 14);
  const lineEntries = model.departments.map(
    (d) =>
      `${d.label} · Sales ${formatStatsMoney(d.sales.usd)} · Margin ${formatStatsPct(d.margin.pct)} · Discard ${formatStatsMoney(d.discard.usd)} · Scrap ${formatStatsMoney(d.scrap.usd)} · After waste ${formatStatsMoney(d.afterWasteProfit.usd)}`
  );
  lineEntries.push('Full tables: use Print / PDF or CSV');
  return { subject, headerLines, lineEntries };
}