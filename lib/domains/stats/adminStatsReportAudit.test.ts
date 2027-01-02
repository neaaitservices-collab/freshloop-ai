import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AdminStatsByDepartment } from '@/components/features/admin/AdminStatsByDepartment';
import { AdminStatsReportActions } from '@/components/features/admin/AdminStatsReportActions';
import { AdminStatsReportView } from '@/components/features/admin/AdminStatsReportView';
import { storeTotalProfitability } from '@/lib/domains/stats/adminStatsDepartmentList';
import {
  departmentProfitability,
  formatStatsPct,
  mergeDepartmentStatsRows,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import {
  STATS_REPORT_DEPARTMENT_NOTE,
  buildStatsReportCsv,
  buildStatsReportMail,
  buildStatsReportModel,
  statsReportBalanceMemoItems,
  statsReportDepartmentTotal,
  statsReportPrintPnlRows,
  statsReportRowsBySection,
  type StatsReportModel,
} from '@/lib/domains/stats/adminStatsReportExport';

function demoDepartments() {
  return mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 200, marginSales: 200, cogs: 70 }],
    [
      { id: 'produce', label: 'Produce', discardDollars: 2.8, scrapDollars: 0 },
      { id: 'grocery', label: 'Grocery', discardDollars: 3.06, scrapDollars: 0 },
      { id: 'kitchen', label: 'Kitchen', discardDollars: 0, scrapDollars: 1.3 },
      { id: 'pantry', label: 'Pantry', discardDollars: 3.66, scrapDollars: 0 },
    ]
  );
}

function demoModel(): StatsReportModel {
  const departments = demoDepartments();
  const profitability = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 10.82,
    countLossDollars: 3016.83,
    countGainDollars: 0,
    stockHandled: 2568,
    rescuedTotal: 8,
  });
  const deptViews = departments.map((row) => departmentProfitability(row, 200));
  return buildStatsReportModel({
    storeName: 'FreshLoop Demo Store',
    periodLabel: 'Dec 14–20 · Toronto',
    printedAtLabel: '2026-12-20, 4:38 p.m.',
    profitability,
    departments: deptViews,
    inventoryValue: 2564.49,
    wastePctStockHandled: 0.4,
    unexplainedLoss: 45.5,
    rescued: 8,
    sales: 200,
  });
}

function liveModel(): StatsReportModel {
  const departments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 5000, marginSales: 5000, cogs: 1750 }],
    [{ id: 'produce', label: 'Produce', discardDollars: 80, scrapDollars: 20 }]
  );
  const profitability = storeProfitability({
    sales: 5000,
    departments,
    knownWasteCost: 100,
    countLossDollars: 0,
    countGainDollars: 50,
    stockHandled: 10000,
    rescuedTotal: 0,
  });
  return buildStatsReportModel({
    storeName: 'Store',
    periodLabel: 'Week',
    printedAtLabel: 'now',
    profitability,
    departments: departments.map((r) => departmentProfitability(r, 5000)),
    inventoryValue: 1,
    wastePctStockHandled: 1,
    unexplainedLoss: 0,
    rescued: 0,
    sales: 5000,
  });
}

function partialModel(): StatsReportModel {
  const departments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 200, marginSales: 150, cogs: 50 }],
    [{ id: 'produce', label: 'Produce', discardDollars: 0, scrapDollars: 0 }]
  );
  const profitability = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 0,
    countLossDollars: 0,
    countGainDollars: 0,
    stockHandled: 1000,
    rescuedTotal: 0,
  });
  return buildStatsReportModel({
    storeName: 'Store',
    periodLabel: 'Partial',
    printedAtLabel: 'now',
    profitability,
    departments: departments.map((r) => departmentProfitability(r, 200)),
    inventoryValue: 0,
    wastePctStockHandled: 0,
    unexplainedLoss: 0,
    rescued: 0,
    sales: 200,
  });
}

test('stats report audit: 8 print rows + denominators', () => {
  const rows = statsReportPrintPnlRows(demoModel());
  assert.equal(rows.length, 8);
  assert.deepEqual(
    rows.map((r) => r.label),
    [
      'Net sales',
      'Cost of goods sold (COGS)',
      'Gross profit (before shrink)',
      'Shrink',
      'Product discard',
      'Scrap buckets',
      'Net count loss',
      'Gross profit after shrink',
    ]
  );
  assert.equal(rows.find((r) => r.key === 'grossProfit')?.emphasis, 'subtotal');
  assert.equal(rows.find((r) => r.key === 'grossProfitAfterShrink')?.emphasis, 'total');
  const sales = 200;
  for (const row of rows) {
    if (row.usd != null && row.pct != null) {
      const expected = (row.usd / sales) * 100;
      assert.ok(Math.abs(row.pct - expected) < 0.01, row.label);
    }
  }
  const shrink = rows.find((r) => r.key === 'shrink');
  assert.equal(formatStatsPct(shrink?.pct ?? null), '>999%');
  const previousTotalShrink = demoModel().storeRows.find((r) => r.label === 'Total shrink');
  assert.equal(shrink?.usd, previousTotalShrink?.usd);
  assert.equal(shrink?.usd, 3027.65);
});

test('stats report audit: inline sub-lines exact', () => {
  const rows = statsReportPrintPnlRows(demoModel());
  const shrink = rows.find((r) => r.key === 'shrink');
  const discard = rows.find((r) => r.key === 'productDiscard');
  const scrap = rows.find((r) => r.key === 'scrapBuckets');
  const netCountLoss = rows.find((r) => r.key === 'netCountLoss');
  const cogs = rows.find((r) => r.key === 'cogs');
  assert.equal(discard?.usd, 9.52);
  assert.equal(scrap?.usd, 1.3);
  assert.equal(netCountLoss?.usd, 3016.83);
  assert.equal(netCountLoss?.subLine, 'Count loss $3,016.83 · Count gain $0.00');
  assert.equal(
    shrink?.subLine,
    'Discarded items + scraps + count loss · 117.9% of stock handled (pilot mode, sales < $1,000)'
  );
  assert.equal(cogs?.usd, 70);
  assert.equal(cogs?.pct, 35);
  assert.equal(cogs?.subLine, undefined);
  assert.equal(shrink?.pilot, true);
});

test('stats report audit: live mode shrink sub-line', () => {
  const model = liveModel();
  const p = storeProfitability({
    sales: 5000,
    departments: mergeDepartmentStatsRows(
      [{ id: 'produce', label: 'Produce', sales: 5000, marginSales: 5000, cogs: 1750 }],
      [{ id: 'produce', label: 'Produce', discardDollars: 80, scrapDollars: 20 }]
    ),
    knownWasteCost: 100,
    countLossDollars: 0,
    countGainDollars: 50,
    stockHandled: 10000,
    rescuedTotal: 0,
  });
  const shrinkRow = model.storeRows.find((r) => r.label === 'Total shrink');
  assert.equal(shrinkRow?.stockHandledPct, null);
  assert.equal(shrinkRow?.pilot, false);
  const printShrink = statsReportPrintPnlRows(model).find((r) => r.key === 'shrink');
  assert.equal(printShrink?.subLine, 'Discarded items + scraps + count loss');
  assert.ok(printShrink?.pct != null && p.shrinkPct != null);
  assert.ok(Math.abs((printShrink?.pct ?? 0) - (p.shrinkPct ?? 0)) < 0.01);
});

test('stats report audit: flat storeRows compat', () => {
  const model = demoModel();
  const labels = model.storeRows.map((r) => r.label);
  for (const required of [
    'Product discard (at cost)',
    'Scrap buckets (at cost)',
    'Known waste (total)',
    'Count variance (net)',
    'Gross count loss',
    'Gross count gain',
    'Net count loss (used in shrink)',
    'Unexplained loss (last count)',
    'Inventory value (on hand now)',
    'Rescued',
    'Recovery rate',
  ]) {
    assert.ok(labels.includes(required), required);
  }
  const netIdx = labels.indexOf('Net sales');
  assert.equal(labels[netIdx + 1], 'Cost of goods sold (COGS)');
  const rescued = model.storeRows.find((r) => r.label === 'Rescued');
  const recovery = model.storeRows.find((r) => r.label === 'Recovery rate');
  assert.equal(rescued?.section, 'memo');
  assert.equal(recovery?.section, 'memo');
  assert.ok(!statsReportPrintPnlRows(model).some((r) => r.label === 'Rescued'));
  assert.ok(!statsReportRowsBySection(model, 'pnl').some((r) => r.label === 'Rescued'));
  const mail = buildStatsReportMail(model);
  assert.equal(mail.headerLines.some((l) => l.includes('Rescued')), false);
  assert.equal(mail.headerLines.some((l) => l.includes('Recovery')), false);
  assert.ok(mail.headerLines.some((l) => l.startsWith('Shrink $3,027.65')));
  assert.ok(mail.headerLines.some((l) => l.startsWith('Product discard $9.52')));
  assert.ok(mail.headerLines.some((l) => l.includes('Scrap buckets $1.30')));
  assert.ok(mail.headerLines.some((l) => l.startsWith('Net count loss $3,016.83')));
  const withStock = model.storeRows.filter((r) => r.stockHandledPct != null);
  assert.equal(withStock.length, 1);
  assert.equal(withStock[0]?.label, 'Total shrink');
  for (const row of model.storeRows) {
    if (row.pct != null) assert.notEqual(Number(row.pct.toFixed(1)), 117.9);
  }
});

test('stats report audit: COGS coverage', () => {
  const full = demoModel();
  const cogsFull = full.storeRows.find((r) => r.label === 'Cost of goods sold (COGS)');
  const net = full.storeRows.find((r) => r.label === 'Net sales');
  const gp = full.storeRows.find((r) => r.label === 'Gross profit (before shrink)');
  assert.equal(cogsFull?.subLine, undefined);
  assert.equal((cogsFull?.usd ?? 0) + (gp?.usd ?? 0), net?.usd);
  const partial = partialModel();
  const cogsPartial = partial.storeRows.find((r) => r.label === 'Cost of goods sold (COGS)');
  assert.equal(cogsPartial?.usd, 50);
  assert.ok(cogsPartial?.subLine?.includes('Cost data covers 75.0% of sales'));
});

test('stats report audit: profitability cogs', () => {
  const departments = demoDepartments();
  const p = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 10.82,
    countLossDollars: 3016.83,
    countGainDollars: 0,
    stockHandled: 2568,
    rescuedTotal: 8,
  });
  const sumCogs = Number(departments.reduce((s, r) => s + r.cogs, 0).toFixed(2));
  assert.equal(p.cogs, sumCogs);
  assert.equal(storeProfitability({ sales: null, departments, knownWasteCost: 0, countLossDollars: 0, countGainDollars: 0, stockHandled: 0, rescuedTotal: 0 }).cogs, null);
  assert.equal(storeProfitability({ sales: 200, departments: null, knownWasteCost: 0, countLossDollars: 0, countGainDollars: 0, stockHandled: 0, rescuedTotal: 0 }).cogs, null);
});

test('stats report audit: Balance & Memo items', () => {
  const items = statsReportBalanceMemoItems(demoModel());
  assert.equal(items.length, 2);
  assert.deepEqual(
    items.map((i) => i.key),
    ['inventory', 'unexplained']
  );
  assert.deepEqual(
    items.map((i) => i.label),
    ['Inventory on hand', 'Unexplained loss (last count)']
  );
  assert.equal(items[0].usd, 2564.49);
  assert.equal(items[1].usd, 45.5);
  assert.equal(items[0].caption, 'Current stock value · outside P&L');
  assert.equal(items[1].caption, '22.8% of sales · audit note');
  assert.equal(items.some((i) => i.label.includes('Rescued')), false);
});

test('stats report audit: department total', () => {
  const model = demoModel();
  const total = statsReportDepartmentTotal(model);
  assert.equal(total.label, 'Store total');
  assert.equal(total.sales.usd, 200);
  assert.equal(total.salesShare.pct, 100);
  assert.equal(total.grossProfit.usd, 130);
  assert.equal(total.margin.pct, 65);
  assert.equal(total.discard.usd, 9.52);
  assert.equal(total.scrap.usd, 1.3);
  assert.equal(total.knownWaste.usd, 10.82);
  assert.equal(total.afterWasteProfit.usd, 119.18);
  assert.equal(formatStatsPct(total.afterWasteMargin.pct), '59.6%');
  const deptViews = demoDepartments().map((row) => departmentProfitability(row, 200));
  assert.equal(total.sales.usd, deptViews.reduce((s, r) => s + r.sales, 0));
  const storeTotal = storeTotalProfitability(deptViews, 200);
  assert.equal(total.sales.usd, storeTotal.sales);
  assert.equal(total.grossProfit.usd, storeTotal.grossProfit);
  assert.equal(total.discard.usd, storeTotal.discardCost);
  assert.equal(total.scrap.usd, storeTotal.scrapCost);
  assert.equal(total.afterWasteProfit.usd, storeTotal.afterWasteProfit);
});

test('stats report audit: CSV structure pilot', () => {
  const csv = buildStatsReportCsv(demoModel());
  const lines = csv.split('\r\n');
  const idx = (needle: string) => lines.findIndex((l) => l.startsWith(needle) || l === needle);
  const storeSummary = idx('Store summary');
  const shrinkBasis = idx('Shrink basis (% of stock handled)');
  const balance = idx('Balance & Audit Notes (outside P&L)');
  const memo = idx('Memo (outside P&L)');
  const dept = idx('Stats by department');
  assert.equal(memo, -1);
  assert.ok(storeSummary < shrinkBasis && shrinkBasis < balance && balance < dept);
  const shrinkLine = lines.find((l) => l.startsWith('Shrink,'));
  assert.ok(shrinkLine);
  const shrinkCells = shrinkLine!.split(',');
  assert.equal(shrinkCells[2], '1513.8');
  assert.ok(lines.some((l) => l.startsWith('Product discard,')));
  assert.ok(lines.some((l) => l.startsWith('Scrap buckets,')));
  assert.ok(lines.some((l) => l.startsWith('Net count loss,')));
  const beforeShrink = lines.slice(0, shrinkBasis);
  assert.ok(!beforeShrink.some((l) => {
    const cells = l.split(',');
    return cells[2] === '117.9';
  }));
  assert.ok(lines.some((l) => l.startsWith('Total shrink % of stock handled,117.9,% of stock handled')));
  assert.equal(lines.some((l) => l.startsWith('Rescued,')), false);
  assert.equal(lines.some((l) => l.startsWith('Recovery rate,')), false);
  assert.equal(csv.includes('Rescued is a memo'), false);
  assert.ok(lines.some((l) => l.startsWith('Store total,') && l.includes(',100,')));
  assert.equal(lines[lines.length - 1], `Note,${STATS_REPORT_DEPARTMENT_NOTE}`);
  assert.ok(shrinkLine!.includes('PILOT'));
});

test('stats report audit: CSV live', () => {
  const csv = buildStatsReportCsv(liveModel());
  assert.ok(!csv.includes('Shrink basis'));
  assert.ok(!csv.includes('PILOT'));
  const shrinkLine = csv.split('\r\n').find((l) => l.startsWith('Shrink,'));
  const usd = 100;
  const expected = Number(((usd / 5000) * 100).toFixed(1));
  assert.ok(shrinkLine?.startsWith(`Shrink,${usd},${expected}`));
  const model = liveModel();
  model.storeRows.push({ label: '=SUM(1)', usd: 1, pct: null });
  assert.match(buildStatsReportCsv(model), /'=SUM\(1\)/);
});

test('stats report audit: rendered PDF markup v2', () => {
  const html = renderToStaticMarkup(
    createElement(AdminStatsReportActions, { model: demoModel(), defaultEmail: null })
  );
  assert.ok(html.includes('General Store &amp; Department Report'));
  assert.ok(html.includes('Dec 14–20 · Toronto'));
  assert.ok(html.includes('1. General Store Metrics (P&amp;L)'));
  assert.ok(html.includes('2. Metrics by Department'));
  for (const label of [
    'Net sales',
    'Cost of goods sold (COGS)',
    'Gross profit (before shrink)',
    'Shrink',
    'Product discard',
    'Scrap buckets',
    'Net count loss',
    'Gross profit after shrink',
  ]) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(html.includes('Count loss $3,016.83 · Count gain $0.00'));
  assert.ok(html.includes('117.9% of stock handled (pilot mode, sales &lt; $1,000)'));
  assert.ok(html.includes('Inventory on hand'));
  assert.ok(html.includes('Unexplained loss (last count)'));
  assert.equal(html.includes('Rescued (memo)'), false);
  assert.equal(html.includes('42.5% recovery of waste + rescued'), false);
  assert.equal(html.includes('Rescued is a memo'), false);
  assert.equal(html.includes('>Known waste<'), false);
  assert.equal(html.includes('>Net count variance<'), false);
  assert.equal(html.includes('>Total shrink<'), false);
  assert.ok(html.includes('Gross profit / Margin'));
  assert.ok(html.includes('Store total'));
  assert.ok(html.includes('Excludes count variance'));
  assert.equal((html.match(/Net sales/g) ?? []).length, 1);
  assert.equal((html.match(/Gross profit \(before shrink\)/g) ?? []).length, 1);
  assert.equal((html.match(/>Shrink</g) ?? []).length, 1);
  assert.equal((html.match(/117\.9% of stock handled/g) ?? []).length, 1);
  assert.equal(html.includes('117.9% of sales'), false);
  assert.equal(html.includes('Recovery rate'), false);
  assert.equal(html.includes('Rescued (memo · outside P&amp;L)'), false);
  assert.equal(html.includes('Balance &amp; Audit Notes'), false);
});

test('stats report audit: print CSS and wiring source guard', () => {
  const src = readFileSync('components/features/admin/AdminStatsReportActions.tsx', 'utf8');
  assert.match(src, /@page/);
  assert.match(src, /size: Letter/);
  assert.match(src, /margin: 0\.45in/);
  assert.match(src, /break-inside: avoid/);
  assert.match(src, /statsReportPrintPnlRows/);
  assert.match(src, /statsReportBalanceMemoItems/);
  assert.match(src, /statsReportDepartmentTotal/);
  assert.match(src, /statsReportFileDate\(new Date\(\)\)/);
  assert.equal(src.includes('const kpis'), false);
  assert.equal(src.includes('print:grid-cols-4'), false);
  assert.equal(src.includes('toISOString().slice(0, 10)'), false);
  const storeStart = src.indexOf('function PrintStoreTable');
  const deptStart = src.indexOf('function PrintDepartmentTable');
  const between = src.slice(storeStart, deptStart);
  assert.equal(between.includes('storeRows'), false);
  assert.equal(between.includes("'Rescued'"), false);
});

test('stats report audit: screen view usd mode', () => {
  const html = renderToStaticMarkup(createElement(AdminStatsReportView, { model: demoModel(), unit: 'usd' }));
  assert.ok(html.includes('General Store Metrics'));
  for (const token of [
    '$200.00',
    '$70.00',
    '$130.00',
    '$3,027.65',
    '−$2,897.65',
    'PILOT',
    'Excl. rent/labour',
    'Discarded items + scraps + count loss',
    '$2,564.49',
    '$45.50',
  ]) {
    assert.ok(html.includes(token), token);
  }
  assert.equal(html.includes('Recovery rate'), false);
  assert.equal(html.includes('Rescued (memo)'), false);
  assert.equal(html.includes('Excl. Rescued'), false);
  assert.equal(html.includes('Known waste'), false);
  assert.equal(html.includes('Net count variance'), false);
  assert.equal(html.includes('Breakdown'), false);
  assert.equal(html.includes('aria-expanded="false"'), true);
  assert.equal((html.match(/Inventory on hand/g) ?? []).length, 1);
  assert.equal((html.match(/Unexplained loss \(last count\)/g) ?? []).length, 1);
  assert.equal((html.match(/>Shrink</g) ?? []).length, 1);
});

test('stats report audit: screen view pct mode', () => {
  const html = renderToStaticMarkup(createElement(AdminStatsReportView, { model: demoModel(), unit: 'pct' }));
  assert.ok(html.includes('$200.00'));
  assert.ok(html.includes('35.0%'));
  assert.ok(html.includes('65.0%'));
  assert.ok(html.includes('&gt;999%'));
  assert.ok(html.includes('&lt;−999%'));
  assert.equal(html.includes('117.9% of stock handled'), false);
  assert.equal(html.includes('&gt;117.9%&lt;'), false);
  assert.ok(html.includes('$2,564.49'));
});

test('stats report audit: screen wiring collapsible and department note', () => {
  const statsSrc = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.match(statsSrc, /AdminStatsReportView/);
  assert.ok(statsSrc.includes('StatsScorecardRows'));
  assert.ok(statsSrc.includes('Breakdown'));
  assert.ok(statsSrc.includes('Excl. rent/labour'));
  assert.equal(statsSrc.includes('Excl. Rescued'), false);
  assert.ok(statsSrc.includes('periodLabel={periodLabel}'));
  assert.match(statsSrc, /const \[statsOpen, setStatsOpen\] = useState\(true\)/);
  assert.match(statsSrc, /aria-expanded=\{statsOpen\}/);
  assert.match(statsSrc, /setStatsOpen\(\(o\) => !o\)/);
  assert.match(statsSrc, /\{statsOpen \? \(/);
  const expandedIdx = statsSrc.indexOf('aria-expanded={statsOpen}');
  const buttonEnd = statsSrc.indexOf('</button>', expandedIdx);
  const buttonChunk = statsSrc.slice(expandedIdx, buttonEnd);
  assert.equal(buttonChunk.includes('StatsUnitToggle'), false);
  assert.ok(statsSrc.indexOf('StatsUnitToggle unit={unit}') > buttonEnd);

  const departments = mergeDepartmentStatsRows(
    [
      { id: 'produce', label: 'Produce', sales: 120, marginSales: 120, cogs: 60 },
      { id: 'kitchen', label: 'Kitchen', sales: 80, marginSales: 80, cogs: 10 },
    ],
    [
      { id: 'produce', label: 'Produce', discardDollars: 5, scrapDollars: 0 },
      { id: 'kitchen', label: 'Kitchen', discardDollars: 2.5, scrapDollars: 3.5 },
    ]
  )
    .filter((row) => row.id === 'produce' || row.id === 'kitchen')
    .map((r) => departmentProfitability(r, 200));
  const deptHtml = renderToStaticMarkup(
    createElement(AdminStatsByDepartment, {
      rows: departments,
      storeSales: 200,
      pending: false,
      unit: 'usd',
      onUnitChange: () => {},
      departmentSalesAvailable: true,
      periodLabel: 'Apr 4',
      defaultOpen: true,
    })
  );
  assert.equal((deptHtml.match(new RegExp(STATS_REPORT_DEPARTMENT_NOTE, 'g')) ?? []).length, 1);
  assert.equal((deptHtml.match(/>Store total</g) ?? []).length, 1);
  assert.equal((deptHtml.match(/aria-haspopup="dialog"/g) ?? []).length, 3);
  assert.equal(deptHtml.includes('<table'), false);

  const deptSrc = readFileSync('components/features/admin/AdminStatsByDepartment.tsx', 'utf8');
  assert.ok(deptSrc.includes('DepartmentStatsModal'));
  assert.ok(deptSrc.includes('aria-haspopup="dialog"'));
  assert.equal(deptSrc.includes('<table'), false);
});