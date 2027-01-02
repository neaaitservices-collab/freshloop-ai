import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatsScorecardRows } from '@/components/features/admin/AdminStats';
import { AdminStatsByDepartment } from '@/components/features/admin/AdminStatsByDepartment';
import {
  DepartmentStatsDetail,
  DepartmentStatsHeader,
} from '@/components/features/admin/DepartmentStatsModal';
import {
  departmentProfitability,
  mergeDepartmentStatsRows,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import { departmentModalModel } from '@/lib/domains/stats/adminStatsDepartmentList';

const rowsIn = mergeDepartmentStatsRows(
  [
    { id: 'produce', label: 'Produce', sales: 120, marginSales: 120, cogs: 60 },
    { id: 'kitchen', label: 'Kitchen', sales: 80, marginSales: 80, cogs: 10 },
  ],
  [
    { id: 'produce', label: 'Produce', discardDollars: 5, scrapDollars: 0 },
    { id: 'kitchen', label: 'Kitchen', discardDollars: 2.5, scrapDollars: 3.5 },
  ]
);
const deptRows = rowsIn
  .filter((row) => row.id === 'produce' || row.id === 'kitchen')
  .map((row) => departmentProfitability(row, 200));

const profitability = storeProfitability({
  sales: 200,
  departments: rowsIn,
  knownWasteCost: 11,
  countLossDollars: 4,
  countGainDollars: 1,
  stockHandled: 1000,
  rescuedTotal: 7,
});

const scorecardBase = {
  periodPending: false,
  rescued: 7,
  inventoryValue: 5533.6,
  sales: 200,
  wastePctStockHandled: 3.1,
  totalWasteValue: 11,
  unexplainedLossLastCount: 2,
  countLossDollars: 4,
  countGainDollars: 1,
  profitability,
};

test('StatsScorecardRows collapsed usd headline order', () => {
  const html = renderToStaticMarkup(
    createElement(StatsScorecardRows, { ...scorecardBase, unit: 'usd', defaultBreakdownOpen: false })
  );
  const salesIdx = html.indexOf('>Sales<');
  const gpIdx = html.indexOf('>Gross profit<');
  const shrinkIdx = html.indexOf('>Total shrink<');
  const afterIdx = html.indexOf('>Gross profit after shrink<');
  assert.ok(salesIdx < gpIdx && gpIdx < shrinkIdx && shrinkIdx < afterIdx);
  assert.match(html, /\$200\.00/);
  assert.match(html, /\$130\.00/);
  assert.match(html, /65\.0% margin · before shrink/);
  assert.match(html, /\$14\.00/);
  assert.match(html, /PILOT/);
  assert.match(html, /Waste \$11\.00 \+ Count loss \$3\.00/);
  assert.match(html, /\$116\.00/);
  assert.match(html, /Excl\. rent\/labour/);
  assert.equal(html.includes('Excl. Rescued'), false);
  assert.match(html, /Breakdown/);
  assert.match(html, /Inventory · Discard\/Scrap · Count/);
  assert.equal(html.includes('Count · Rescued'), false);
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.includes('>Inventory value<'), false);
  assert.equal(html.includes('>Known waste<'), false);
  assert.equal(html.includes('Product discard'), false);
  assert.equal(html.includes('>Count variance<'), false);
  assert.equal(html.includes('>Unexplained loss<'), false);
  assert.equal(html.includes('Recovery rate'), false);
  assert.equal(html.includes('>Waste % of stock handled<'), false);
});

test('StatsScorecardRows expanded usd breakdown rows', () => {
  const html = renderToStaticMarkup(
    createElement(StatsScorecardRows, { ...scorecardBase, unit: 'usd', defaultBreakdownOpen: true })
  );
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, />Inventory value</);
  assert.match(html, /On hand now/);
  assert.match(html, /\$5,533\.60/);
  assert.match(html, />Known waste</);
  assert.match(html, /Product discard \$7\.50 · Scrap buckets \$3\.50/);
  assert.match(html, />Count variance \(net\)</);
  assert.match(html, /Loss \$4\.00 · Gain \$1\.00/);
  assert.match(html, /−\$3\.00/);
  assert.match(html, />Unexplained loss \(last count\)</);
  assert.match(html, /\$2\.00/);
  assert.match(html, />Waste % of stock handled</);
  assert.match(html, /3\.1%/);
  assert.equal(html.includes('Rescued (memo'), false);
  assert.equal(html.includes('Recovery rate'), false);
  assert.ok(html.indexOf('>Sales<') < html.indexOf('>Inventory value<'));
});

test('StatsScorecardRows pct collapsed and expanded rescued copy', () => {
  const collapsed = renderToStaticMarkup(
    createElement(StatsScorecardRows, { ...scorecardBase, unit: 'pct', defaultBreakdownOpen: false })
  );
  assert.match(collapsed, /\$200\.00/);
  assert.match(collapsed, /Base for all % figures/);
  assert.match(collapsed, /65\.0%/);
  assert.match(collapsed, /\$130\.00 · before shrink/);
  assert.match(collapsed, /1\.4%/);
  assert.match(collapsed, /% of stock handled/);
  assert.match(collapsed, /58\.0%/);

  const expanded = renderToStaticMarkup(
    createElement(StatsScorecardRows, { ...scorecardBase, unit: 'pct', defaultBreakdownOpen: true })
  );
  assert.match(expanded, />Inventory value</);
  assert.match(expanded, /Not a % metric/);
  assert.match(expanded, /Product discard 3\.8% · Scrap 1\.8%/);
  assert.equal(expanded.includes('Recovery rate'), false);
  assert.equal(expanded.includes('Rescued (memo'), false);
});

test('AdminStatsByDepartment list markup', () => {
  const usd = renderToStaticMarkup(
    createElement(AdminStatsByDepartment, {
      rows: deptRows,
      storeSales: 200,
      pending: false,
      unit: 'usd',
      onUnitChange: () => {},
      departmentSalesAvailable: true,
      periodLabel: 'Apr 4',
      defaultOpen: true,
    })
  );
  assert.match(usd, /Stats by department/);
  assert.match(usd, />Produce</);
  assert.match(usd, /Sales \$120\.00 · Waste \$5\.00/);
  assert.match(usd, /\$55\.00/);
  assert.match(usd, />Kitchen</);
  assert.match(usd, /Sales \$80\.00 · Waste \$6\.00/);
  assert.match(usd, /\$64\.00/);
  assert.match(usd, />Store total</);
  assert.match(usd, /Sales \$200\.00 · Waste \$11\.00/);
  assert.match(usd, /\$119\.00/);
  assert.equal((usd.match(/aria-haspopup="dialog"/g) ?? []).length, 3);
  assert.match(usd, /After waste/);
  assert.equal(usd.includes('<table'), false);
  assert.equal(usd.includes('role="dialog"'), false);

  const pct = renderToStaticMarkup(
    createElement(AdminStatsByDepartment, {
      rows: deptRows,
      storeSales: 200,
      pending: false,
      unit: 'pct',
      onUnitChange: () => {},
      departmentSalesAvailable: true,
      periodLabel: 'Apr 4',
      defaultOpen: true,
    })
  );
  assert.match(pct, /Sales 60\.0% · Waste 4\.2%/);
  assert.match(pct, /45\.8%/);
  assert.match(pct, /Sales 40\.0% · Waste 7\.5%/);
  assert.match(pct, /80\.0%/);
  assert.match(pct, /59\.5%/);

  const closed = renderToStaticMarkup(
    createElement(AdminStatsByDepartment, {
      rows: deptRows,
      storeSales: 200,
      pending: false,
      unit: 'usd',
      onUnitChange: () => {},
      departmentSalesAvailable: true,
      periodLabel: 'Apr 4',
    })
  );
  assert.match(closed, /aria-expanded="false"/);
  assert.equal(closed.includes('Sales $120.00'), false);
});

test('Department stats modal pieces and source guards', () => {
  const produce = deptRows.find((row) => row.id === 'produce')!;
  const model = departmentModalModel({
    row: produce,
    periodLabel: 'Apr 4',
    salesAvailable: true,
  });
  const header = renderToStaticMarkup(
    createElement(DepartmentStatsHeader, { model, titleId: 'x', onClose: () => {} })
  );
  assert.match(header, /DEPARTMENT STATS/);
  assert.match(header, />Produce</);
  assert.match(header, /Apr 4 · 60\.0% of store sales/);
  assert.match(header, /aria-label="Close"/);
  assert.match(header, /id="x"/);

  const detail = renderToStaticMarkup(createElement(DepartmentStatsDetail, { model }));
  assert.match(detail, /SALES/);
  assert.match(detail, /GROSS MARGIN/);
  assert.match(detail, /\$120\.00/);
  assert.match(detail, /60\.0% of store/);
  assert.match(detail, /50\.0%/);
  assert.match(detail, /\$60\.00 gross profit/);
  assert.match(detail, /Known waste \(total\)/);
  assert.match(detail, /↳ Product discard/);
  assert.match(detail, /↳ Scrap buckets/);
  assert.match(detail, /After-waste profit/);
  assert.match(detail, /\$55\.00/);
  assert.match(detail, /45\.8%/);

  const modalSource = readFileSync('components/features/admin/DepartmentStatsModal.tsx', 'utf8');
  assert.match(modalSource, /ModalShell/);
  assert.match(modalSource, /labelledBy=\{titleId\}/);
  assert.match(modalSource, />Close</);
  assert.match(modalSource, /onClick=\{onClose\}/);
  assert.doesNotMatch(modalSource, /createPortal/);
  assert.doesNotMatch(modalSource, /addEventListener/);

  const deptSource = readFileSync('components/features/admin/AdminStatsByDepartment.tsx', 'utf8');
  assert.match(deptSource, /DepartmentStatsModal/);
  assert.match(deptSource, /aria-haspopup="dialog"/);
  assert.equal(deptSource.includes('<table'), false);
});

test('AdminStats source guard strings', () => {
  const source = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.match(source, /Breakdown/);
  assert.match(source, /aria-expanded/);
  assert.match(source, /periodLabel=\{periodLabel\}/);
  assert.match(source, /Excl\. rent\/labour/);
  assert.equal(source.includes('Excl. Rescued'), false);
  assert.equal(source.includes('Count · Rescued'), false);
  assert.equal(source.includes('Recovery rate · of waste + rescued'), false);
  assert.equal(source.includes('Rescued (memo'), false);
  assert.match(source, /Waste by department/);
  assert.match(source, /<details/);
  assert.match(source, /Subtracted from main inventory/);
  assert.match(source, /Waste % of stock handled/);
  assert.equal(source.includes('Scraps'), false);
  assert.equal(source.includes('>Lost<'), false);
  assert.equal(source.includes('FreshloopCostPanel'), false);
  assert.equal(source.includes('Payback'), false);
  assert.equal(source.includes('Money saved'), false);
});