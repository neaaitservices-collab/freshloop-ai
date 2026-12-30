import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scrapBucketInputsFromSettings } from '@/lib/domains/stats/scrapBucketEconomics';
import { foldSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import { foldWasteSplitByDepartment } from '@/lib/domains/stats/adminWasteByDepartment';

const read = (path: string) => readFileSync(path, 'utf8');

test('source guards: admin stats minimalist sprint', () => {
  const dateFilter = read('components/features/admin/StatsDateFilter.tsx');
  assert.match(dateFilter, /'7d'/);
  assert.match(dateFilter, /'30d'/);
  assert.match(dateFilter, /'90d'/);
  assert.match(dateFilter, /'MTD'/);
  assert.match(dateFilter, /aria-label="Month to date"/);

  const waste = read('components/features/admin/WasteSemaphoreCard.tsx');
  assert.equal(waste.includes('Lamp'), false);

  const actions = read('components/features/admin/AdminStatsReportActions.tsx');
  assert.match(actions, /grid-cols-3/);

  const reportView = read('components/features/admin/AdminStatsReportView.tsx');
  assert.match(reportView, /border-l-2/);
  assert.equal((reportView.match(/<AdminStatsItemBreakdownPanel/g) ?? []).length, 1);
  const invIdx = reportView.indexOf("item.key === 'inventory' && inventoryByItem");
  const panelIdx = reportView.indexOf('<AdminStatsItemBreakdownPanel');
  assert.ok(invIdx !== -1 && panelIdx > invIdx);
  const mapStart = reportView.indexOf('balanceItems.map');
  const mapClose = reportView.indexOf('})}', mapStart);
  assert.ok(panelIdx > mapStart && panelIdx < mapClose);

  const loader = read('lib/domains/stats/statsItemBreakdownsLoader.ts');
  assert.match(
    loader,
    /COUNT_LOSS'::"TransactionType" AND t\."Qty_Change" < 0 THEN t\."Qty_Change"/
  );
  assert.equal(loader.includes('COALESCE(SUM(t."Qty_Change"), 0)::float8 AS "varianceQty"'), false);

  const wasteDept = read('lib/domains/stats/adminWasteByDepartment.ts');
  const salesDept = read('lib/domains/stats/adminSalesMarginByDepartment.ts');
  assert.match(wasteDept, /bucket\.id === 'kitchen'/);
  assert.match(salesDept, /bucket\.id === 'kitchen'/);

  const byDept = read('components/features/admin/AdminStatsByDepartment.tsx');
  assert.equal((byDept.match(/After waste/g) ?? []).length, 1);
});

const pricing = scrapBucketInputsFromSettings({
  scrapBucketVolumeL: 20,
  estimatedWeightPerLiterKg: 1,
  defaultScrapCostPerKg: 1,
});

test('kitchen waste bucket label stays Kitchen for produce-origin scrap', () => {
  const split = foldWasteSplitByDepartment(
    [{ department: 'PRODUCE', kitchen: 1, discard_cents: 0, scrap_cents: 260, fallback_buckets: 0 }],
    pricing
  );
  const kitchen = split.get('kitchen');
  assert.ok(kitchen);
  assert.equal(kitchen.label, 'Kitchen');
});

test('kitchen sales bucket label stays Kitchen for produce-origin kitchen prep', () => {
  const rows = foldSalesMarginByDepartment([
    { department: 'PRODUCE', kitchen: 1, sales_cents: 500, margin_cents: 0, cogs_cents: 0 },
  ]);
  const kitchen = rows.find((r) => r.id === 'kitchen');
  assert.ok(kitchen);
  assert.equal(kitchen.label, 'Kitchen');
});