import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { AdminStatsShrinkBreakdown } from '@/components/features/admin/AdminStatsShrinkBreakdown';
import {
  departmentProfitability,
  mergeDepartmentStatsRows,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import { buildStatsReportModel, type StatsReportModel } from '@/lib/domains/stats/adminStatsReportExport';
import {
  buildAdminStatsShrinkBreakdown,
  shrinkPartsSum,
} from '@/lib/domains/stats/adminStatsShrinkBreakdown';
import {
  buildKnownWasteByItemBreakdown,
  type StatsItemBreakdown,
} from '@/lib/domains/stats/statsItemBreakdowns';

function demoModel(countGainDollars = 0): StatsReportModel {
  const departments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 200, marginSales: 200, cogs: 70 }],
    [
      { id: 'produce', label: 'Produce', discardDollars: 2.8, scrapDollars: 0 },
      { id: 'grocery', label: 'Grocery', discardDollars: 3.06, scrapDollars: 0 },
      { id: 'kitchen', label: 'Kitchen', discardDollars: 0, scrapDollars: 1.3 },
      { id: 'pantry', label: 'Pantry', discardDollars: 3.66, scrapDollars: 0 },
    ]
  );
  const profitability = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 10.82,
    countLossDollars: 3016.83,
    countGainDollars,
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

function demoKnownWaste(): StatsItemBreakdown {
  return buildKnownWasteByItemBreakdown(
    [
      {
        productId: 'bananas',
        productName: 'Bananas',
        unitType: 'KG',
        discardQty: 2,
        discardCents: 280,
        scrapCents: 0,
        fallbackBuckets: 0,
        scrapBucketCount: 0,
      },
      {
        productId: 'milk',
        productName: 'Milk',
        unitType: 'LITER',
        discardQty: 3,
        discardCents: 306,
        scrapCents: 0,
        fallbackBuckets: 0,
        scrapBucketCount: 0,
      },
      {
        productId: 'bread',
        productName: 'Bread',
        unitType: null,
        discardQty: 4,
        discardCents: 366,
        scrapCents: 0,
        fallbackBuckets: 0,
        scrapBucketCount: 0,
      },
      {
        productId: 'kitchen-scrap',
        productName: 'Prep trim',
        unitType: null,
        discardQty: 0,
        discardCents: 0,
        scrapCents: 130,
        fallbackBuckets: 0,
        scrapBucketCount: 2,
      },
    ],
    1
  );
}

test('shrink breakdown keeps discard rows and excludes scrap buckets', () => {
  const breakdown = buildAdminStatsShrinkBreakdown(demoModel(), demoKnownWaste());
  assert.deepEqual(
    breakdown.discards.map((row) => row.name),
    ['Bread', 'Milk', 'Bananas']
  );
  assert.equal(
    breakdown.discards.some((row) => row.name.includes('Scrap')),
    false
  );
  assert.equal(breakdown.discards.find((row) => row.name === 'Bananas')?.qty, 2);
  assert.equal(breakdown.discards.find((row) => row.name === 'Bananas')?.unit, 'KG');
  assert.equal(breakdown.discards.find((row) => row.name === 'Bananas')?.id, 'discard-bananas');
  assert.equal(new Set(breakdown.discards.map((row) => row.id)).size, breakdown.discards.length);
  assert.equal(breakdown.scrapsTotal, 1.3);
});

test('shrink breakdown sorts discarded items by dollar amount descending', () => {
  const breakdown = buildAdminStatsShrinkBreakdown(demoModel(), demoKnownWaste());
  assert.deepEqual(
    breakdown.discards.map((row) => row.cost),
    [3.66, 3.06, 2.8]
  );
});

test('shrink breakdown empty discards render the empty state', () => {
  const breakdown = buildAdminStatsShrinkBreakdown(demoModel(), { total: 1.3, items: [] });
  assert.equal(breakdown.discards.length, 0);
  const html = renderToStaticMarkup(
    createElement(AdminStatsShrinkBreakdown, { breakdown, panelId: 'shrink-panel' })
  );
  assert.equal(breakdown.itemDetailsAvailable, true);
  assert.ok(html.includes('No discards in this period.'));
  assert.equal(html.includes('Item details unavailable'), false);
  assert.ok(html.includes('Scraps total'));
  assert.ok(html.includes('Scrap buckets'));
  assert.ok(html.includes('Net count loss'));
});

test('shrink breakdown shows item details unavailable when waste items failed to load and Shrink is positive', () => {
  const breakdown = buildAdminStatsShrinkBreakdown(demoModel(), null);
  assert.equal(breakdown.itemDetailsAvailable, false);
  assert.equal(breakdown.discards.length, 0);
  assert.ok((breakdown.total ?? 0) > 0);
  const html = renderToStaticMarkup(
    createElement(AdminStatsShrinkBreakdown, { breakdown, panelId: 'shrink-unavailable' })
  );
  assert.ok(html.includes('Item details unavailable'));
  assert.equal(html.includes('No discards in this period.'), false);
  assert.ok(html.includes('Scraps total'));
  assert.ok(html.includes('Net count loss'));
});

test('shrink parts reconcile with Total shrink and Shrink total matches the fixture', () => {
  const model = demoModel();
  const previousTotalShrink = model.storeRows.find((row) => row.label === 'Total shrink')?.usd ?? null;
  const breakdown = buildAdminStatsShrinkBreakdown(model, demoKnownWaste());
  assert.equal(breakdown.total, previousTotalShrink);
  assert.equal(breakdown.total, 3027.65);
  assert.equal(shrinkPartsSum(breakdown), previousTotalShrink);
  assert.equal(breakdown.netCountLoss, 3016.83);
  assert.equal(breakdown.countLoss, 3016.83);
  assert.equal(breakdown.countGain, 0);
});

test('shrink breakdown shows count gain and keeps net count loss at zero when gain exceeds loss', () => {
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
  const model = buildStatsReportModel({
    storeName: 'Store',
    periodLabel: 'Week',
    printedAtLabel: 'now',
    profitability,
    departments: departments.map((row) => departmentProfitability(row, 5000)),
    inventoryValue: 1,
    wastePctStockHandled: 1,
    unexplainedLoss: 0,
    rescued: 0,
    sales: 5000,
  });
  const knownWaste = buildKnownWasteByItemBreakdown(
    [
      {
        productId: 'apples',
        productName: 'Apples',
        unitType: 'KG',
        discardQty: 10,
        discardCents: 8000,
        scrapCents: 2000,
        fallbackBuckets: 0,
        scrapBucketCount: 1,
      },
    ],
    1
  );
  const breakdown = buildAdminStatsShrinkBreakdown(model, knownWaste);
  const previousTotalShrink = model.storeRows.find((row) => row.label === 'Total shrink')?.usd ?? null;
  assert.equal(breakdown.countGain, 50);
  assert.equal(breakdown.countLoss, 0);
  assert.equal(breakdown.netCountLoss, 0);
  assert.equal(breakdown.total, previousTotalShrink);
  assert.equal(breakdown.total, 100);
  assert.equal(shrinkPartsSum(breakdown), 100);
  const html = renderToStaticMarkup(
    createElement(AdminStatsShrinkBreakdown, { breakdown, panelId: 'shrink-gain' })
  );
  assert.ok(html.includes('Count loss $0.00 · Count gain $50.00'));
  assert.ok(html.includes('Apples'));
  assert.equal(html.includes('Scrap buckets)') || html.includes('Prep trim'), false);
});
