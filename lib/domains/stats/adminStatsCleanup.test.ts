import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AdminStatsByDepartment } from '@/components/features/admin/AdminStatsByDepartment';
import {
  departmentProfitability,
  formatStatsMoney,
  mergeDepartmentStatsRows,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import {
  buildStatsReportCsv,
  buildStatsReportMail,
  buildStatsReportModel,
  statsReportPrintPnlRows,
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
  return buildStatsReportModel({
    storeName: 'FreshLoop Demo Store',
    periodLabel: 'Dec 14–20 · Toronto',
    printedAtLabel: '2026-12-20, 4:38 p.m.',
    profitability,
    departments: departments.map((row) => departmentProfitability(row, 200)),
    inventoryValue: 2564.49,
    wastePctStockHandled: 0.4,
    unexplainedLoss: 45.5,
    rescued: 8,
    sales: 200,
  });
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function atMostOneDecimal(cell: string): boolean {
  if (cell === '') return true;
  return /^-?\d+(\.\d)?$/.test(cell);
}

test('admin stats cleanup: CSV omits duplicate count rows and notes variance', () => {
  const model = demoModel();
  const csv = buildStatsReportCsv(model);
  const lines = csv.split('\r\n');
  assert.equal(
    lines.some((l) => l.startsWith('Gross count loss,')),
    false
  );
  assert.equal(
    lines.some((l) => l.startsWith('Gross count gain,')),
    false
  );
  assert.equal(
    lines.some((l) => l.startsWith('Net count loss (used in shrink),')),
    false
  );
  const netCountLossLine = lines.find((l) => l.startsWith('Net count loss,'));
  assert.ok(netCountLossLine);
  const netCountLossCells = parseCsvLine(netCountLossLine);
  assert.equal(netCountLossCells[0], 'Net count loss');
  assert.equal(netCountLossCells[3], 'Count loss $3,016.83 · Count gain $0.00');
  assert.ok(lines.some((l) => l.startsWith('Product discard,')));
  assert.ok(lines.some((l) => l.startsWith('Scrap buckets,')));
  assert.ok(lines.some((l) => l.startsWith('Shrink,')));
  assert.equal(lines.some((l) => l.startsWith('Known waste (total),')), false);
  assert.equal(lines.some((l) => l.startsWith('Count variance (net),')), false);
});

test('admin stats cleanup: storeRows and print P&L keep count variance detail', () => {
  const model = demoModel();
  const labels = model.storeRows.map((r) => r.label);
  assert.ok(labels.includes('Gross count loss'));
  assert.ok(labels.includes('Gross count gain'));
  assert.ok(labels.includes('Net count loss (used in shrink)'));
  const rows = statsReportPrintPnlRows(model);
  assert.equal(rows.length, 8);
  assert.equal(
    rows.find((r) => r.key === 'netCountLoss')?.subLine,
    'Count loss $3,016.83 · Count gain $0.00'
  );
});

test('admin stats cleanup: department CSV percents use 1 decimal', () => {
  const csv = buildStatsReportCsv(demoModel());
  const lines = csv.split('\r\n');
  const deptHeader = lines.findIndex((l) => l.startsWith('Department,Sales,Sales share %'));
  assert.ok(deptHeader >= 0);
  const pctIndexes = [2, 4, 8, 10];
  for (let i = deptHeader + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    if (line.startsWith('Note,')) break;
    const cells = parseCsvLine(line);
    if (cells.length < 11) continue;
    for (const idx of pctIndexes) {
      assert.ok(atMostOneDecimal(cells[idx] ?? ''), `${cells[0]} col ${idx}: ${cells[idx]}`);
    }
  }
  const storeTotal = lines.find((l) => l.startsWith('Store total,'));
  assert.ok(storeTotal);
  const totalCells = parseCsvLine(storeTotal);
  for (const idx of pctIndexes) {
    assert.ok(atMostOneDecimal(totalCells[idx] ?? ''), `Store total col ${idx}: ${totalCells[idx]}`);
  }
});

test('admin stats cleanup: email header includes shrink parts', () => {
  const mail = buildStatsReportMail(demoModel());
  const shrinkIdx = mail.headerLines.findIndex((l) => l.startsWith('Shrink '));
  const discardIdx = mail.headerLines.findIndex((l) => l.startsWith('Product discard '));
  const netCountLossIdx = mail.headerLines.findIndex((l) => l.startsWith('Net count loss '));
  assert.ok(shrinkIdx >= 0);
  assert.equal(discardIdx, shrinkIdx + 1);
  assert.equal(netCountLossIdx, discardIdx + 1);
  assert.equal(
    mail.headerLines[netCountLossIdx],
    `Net count loss ${formatStatsMoney(3016.83)} · Count loss ${formatStatsMoney(3016.83)} · Count gain ${formatStatsMoney(0)}`
  );
  assert.ok(mail.headerLines.length <= 14);
  assert.equal(mail.headerLines.some((l) => l.includes('Rescued')), false);
  assert.equal(mail.headerLines.some((l) => l.includes('Recovery')), false);

  const missing = demoModel();
  const countRow = missing.storeRows.find((r) => r.label === 'Net count loss (used in shrink)');
  assert.ok(countRow);
  countRow.usd = null;
  const missingMail = buildStatsReportMail(missing);
  assert.ok(
    missingMail.headerLines.some((l) => l.startsWith(`Net count loss ${formatStatsMoney(null)}`))
  );
  assert.ok(missingMail.headerLines.length <= 14);
});

test('admin stats cleanup: department notes merged and one unit toggle', () => {
  const departments = demoDepartments().map((row) => departmentProfitability(row, 200));
  const html = renderToStaticMarkup(
    createElement(AdminStatsByDepartment, {
      rows: departments,
      storeSales: 200,
      pending: false,
      unit: 'usd',
      onUnitChange: () => {},
      departmentSalesAvailable: true,
      periodLabel: 'Dec 14–20',
      defaultOpen: true,
    })
  );
  const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  );
  const noteParagraphs = paragraphs.filter(
    (text) => text.includes('Excludes count variance') && text.includes('Discard and scrap at cost')
  );
  assert.equal(noteParagraphs.length, 1);
  assert.equal(html.includes('aria-label="Display unit"'), false);

  const statsSrc = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.ok(statsSrc.includes('StatsUnitToggle unit={unit}'));
});
