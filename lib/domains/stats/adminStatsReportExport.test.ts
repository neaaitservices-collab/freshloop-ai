import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildCountReportCompose } from '@/lib/domains/inventory/countSessions/countReportMail';
import {
  mergeDepartmentStatsRows,
  departmentProfitability,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import {
  buildStatsReportCsv,
  buildStatsReportMail,
  buildStatsReportModel,
  statsReportFileDate,
  statsReportFileName,
} from '@/lib/domains/stats/adminStatsReportExport';

function sampleModel() {
  const departments = mergeDepartmentStatsRows(
    [
      { id: 'produce', label: 'Produce', sales: 120, marginSales: 120, cogs: 60 },
      { id: 'kitchen', label: 'Kitchen', sales: 80, marginSales: 80, cogs: 10 },
    ],
    [
      { id: 'produce', label: 'Produce', discardDollars: 5, scrapDollars: 0 },
      { id: 'kitchen', label: 'Kitchen', discardDollars: 2.5, scrapDollars: 3.5 },
    ]
  );
  const profitability = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 11,
    countLossDollars: 3000,
    countGainDollars: 0,
    stockHandled: 6022,
    rescuedTotal: 11,
  });
  const deptViews = departments.map((row) => departmentProfitability(row, 200));
  return buildStatsReportModel({
    storeName: 'Fresh Store',
    periodLabel: 'Apr 4',
    printedAtLabel: '2026-04-04 10:00',
    profitability,
    departments: deptViews,
    inventoryValue: 1000,
    wastePctStockHandled: 5,
    unexplainedLoss: 2,
    rescued: 11,
    sales: 200,
  });
}

test('buildStatsReportCsv format and pilot row', () => {
  const model = sampleModel();
  model.departments[0].label = 'Produce, Fresh';
  model.storeRows.push({ label: '=SUM(1)', usd: 1, pct: null });
  const csv = buildStatsReportCsv(model);
  assert.match(csv, /\r\n/);
  assert.match(csv, /"Produce, Fresh"/);
  assert.match(csv, /'=SUM\(1\)/);
  assert.match(csv, /Product discard/);
  assert.match(csv, /Scrap buckets/);
  assert.match(csv, /(?:^|\r\n)Shrink,/);
  assert.match(csv, /(?:^|\r\n)Net count loss,/);
  assert.doesNotMatch(csv, /(?:^|\r\n)Rescued,/);
  assert.doesNotMatch(csv, /(?:^|\r\n)Recovery rate,/);
  assert.match(csv, /PILOT/);
  assert.match(csv, /-2881/);
  const liveDepartments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 5000, marginSales: 5000, cogs: 1750 }],
    [{ id: 'produce', label: 'Produce', discardDollars: 80, scrapDollars: 20 }]
  );
  const live = buildStatsReportModel({
    storeName: 'Store',
    periodLabel: 'Week',
    printedAtLabel: 'now',
    profitability: storeProfitability({
      sales: 5000,
      departments: liveDepartments,
      knownWasteCost: 100,
      countLossDollars: 0,
      countGainDollars: 50,
      stockHandled: 10000,
      rescuedTotal: 0,
    }),
    departments: liveDepartments.map((r) => departmentProfitability(r, 5000)),
    inventoryValue: 1,
    wastePctStockHandled: 1,
    unexplainedLoss: 0,
    rescued: 0,
    sales: 5000,
  });
  const liveCsv = buildStatsReportCsv(live);
  assert.doesNotMatch(liveCsv, /PILOT/);
});

test('buildStatsReportMail and statsReportFileName', () => {
  const model = sampleModel();
  model.departments[0].label = 'Produce, Fresh';
  const mail = buildStatsReportMail(model);
  assert.ok(mail.headerLines.length <= 14);
  assert.ok(mail.headerLines.some((line) => line.startsWith('Shrink ')));
  assert.ok(mail.headerLines.some((line) => line.startsWith('Product discard ')));
  assert.ok(mail.headerLines.some((line) => line.includes('Scrap buckets ')));
  assert.ok(mail.headerLines.some((line) => line.startsWith('Net count loss ')));
  assert.equal(mail.headerLines.some((line) => line.includes('Rescued')), false);
  assert.equal(mail.headerLines.some((line) => line.includes('Recovery')), false);
  assert.match(mail.lineEntries[0], /Discard/);
  assert.match(mail.lineEntries[0], /Scrap/);
  const compose = buildCountReportCompose({
    to: 'manager@example.com',
    subject: mail.subject,
    headerLines: mail.headerLines,
    lineEntries: mail.lineEntries,
  });
  assert.equal(compose.ok, true);
  assert.equal(statsReportFileName('Apr 4, 2026!', '2026-04-04'), 'freshloop-stats-apr-4-2026-2026-04-04.csv');
});

test('statsReportFileDate uses America/Toronto calendar day', () => {
  assert.equal(statsReportFileDate(new Date('2026-12-21T03:30:00.000Z')), '2026-12-20');
  assert.equal(statsReportFileDate(new Date('2026-07-01T02:00:00.000Z')), '2026-06-30');
  assert.equal(statsReportFileDate(new Date('2026-12-20T15:00:00.000Z')), '2026-12-20');
  assert.equal(
    statsReportFileName('Apr 4', '2026-12-20'),
    'freshloop-stats-apr-4-2026-12-20.csv'
  );
  const actionsSource = readFileSync('components/features/admin/AdminStatsReportActions.tsx', 'utf8');
  assert.equal(actionsSource.includes('toISOString().slice(0, 10)'), false);
  assert.match(actionsSource, /statsReportFileDate\(new Date\(\)\)/);
});

test('buildStatsReportCsv guards leading tab and carriage return', () => {
  const model = sampleModel();
  model.storeRows.push(
    { label: '\t=1', usd: 1, pct: null },
    { label: '\r=2', usd: 2, pct: null },
    { label: '-5 off', usd: 3, pct: null },
    { label: 'Net', usd: -2, pct: null }
  );
  const csv = buildStatsReportCsv(model);
  assert.match(csv, /'\t=1,1,/);
  assert.ok(csv.includes('"' + "'\r=2" + '"'));
  assert.match(csv, /'-5 off,3,/);
  assert.match(csv, /Net,-2,/);
  assert.equal(csv.includes("',-2"), false);
});