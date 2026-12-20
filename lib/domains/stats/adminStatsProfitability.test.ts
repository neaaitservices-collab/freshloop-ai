import assert from 'node:assert/strict';
import test from 'node:test';
import {
  departmentProfitability,
  formatStatsPct,
  mergeDepartmentStatsRows,
  PILOT_SALES_THRESHOLD,
  storeProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';

test('pilot shrink and gross profit after shrink', () => {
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
  const p = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 11,
    countLossDollars: 3000,
    countGainDollars: 0,
    stockHandled: 6022,
    rescuedTotal: 11,
  });
  assert.equal(p.grossProfit, 130);
  assert.equal(p.discardCost, 7.5);
  assert.equal(p.scrapCost, 3.5);
  assert.equal(p.countVarianceNet, -3000);
  assert.equal(p.netCountLoss, 3000);
  assert.equal(p.totalShrinkCost, 3011);
  assert.equal(p.shrinkMode, 'pilot');
  assert.equal(p.shrinkPct, 50);
  assert.match(p.shrinkBasisLabel, /% of stock handled/);
  assert.equal(p.grossProfitAfterShrink, -2881);
  assert.equal(p.adjustedGrossMarginPct, -1440.5);
  assert.equal(p.recoveryRatePct, 50);
  const rescuedBump = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 11,
    countLossDollars: 3000,
    countGainDollars: 0,
    stockHandled: 6022,
    rescuedTotal: 99,
  });
  assert.equal(rescuedBump.grossProfitAfterShrink, p.grossProfitAfterShrink);
});

test('live shrink at sales threshold', () => {
  const departments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 5000, marginSales: 5000, cogs: 1750 }],
    [{ id: 'produce', label: 'Produce', discardDollars: 80, scrapDollars: 20 }]
  );
  const p = storeProfitability({
    sales: 5000,
    departments,
    knownWasteCost: 100,
    countLossDollars: 0,
    countGainDollars: 50,
    stockHandled: 10000,
    rescuedTotal: 0,
  });
  assert.equal(p.grossProfit, 3250);
  assert.equal(p.netCountLoss, 0);
  assert.equal(p.totalShrinkCost, 100);
  assert.equal(p.shrinkMode, 'live');
  assert.equal(p.shrinkPct, 2);
  assert.equal(p.grossProfitAfterShrink, 3200);
  assert.equal(p.adjustedGrossMarginPct, 64);
  const pilot = storeProfitability({
    sales: 999.99,
    departments,
    knownWasteCost: 100,
    countLossDollars: 0,
    countGainDollars: 0,
    stockHandled: 5000,
    rescuedTotal: 0,
  });
  assert.equal(pilot.shrinkMode, 'pilot');
  const live = storeProfitability({
    sales: 1000,
    departments,
    knownWasteCost: 100,
    countLossDollars: 0,
    countGainDollars: 0,
    stockHandled: 5000,
    rescuedTotal: 0,
  });
  assert.equal(live.shrinkMode, 'live');
});

test('null-safe profitability inputs', () => {
  const departments = mergeDepartmentStatsRows(
    [{ id: 'produce', label: 'Produce', sales: 10, marginSales: 10, cogs: 5 }],
    [{ id: 'produce', label: 'Produce', discardDollars: 1, scrapDollars: 0 }]
  );
  const noSales = storeProfitability({
    sales: null,
    departments,
    knownWasteCost: 1,
    countLossDollars: 0,
    countGainDollars: 0,
    stockHandled: 100,
    rescuedTotal: 0,
  });
  assert.equal(noSales.grossProfit, null);
  assert.equal(noSales.adjustedGrossMarginPct, null);
  const noLoss = storeProfitability({
    sales: 100,
    departments,
    knownWasteCost: 1,
    countLossDollars: null,
    countGainDollars: 0,
    stockHandled: 100,
    rescuedTotal: 0,
  });
  assert.equal(noLoss.totalShrinkCost, null);
  assert.equal(noLoss.grossProfitAfterShrink, null);
  const zeroStock = storeProfitability({
    sales: 200,
    departments,
    knownWasteCost: 11,
    countLossDollars: 0,
    countGainDollars: 0,
    stockHandled: 0,
    rescuedTotal: 0,
  });
  assert.equal(zeroStock.shrinkPct, null);
});

test('department profitability row math', () => {
  const produce = departmentProfitability(
    {
      id: 'produce',
      label: 'Produce',
      sales: 120,
      marginSales: 120,
      cogs: 60,
      discardDollars: 5,
      scrapDollars: 0,
    },
    200
  );
  assert.equal(produce.salesSharePct, 60);
  assert.equal(produce.marginPct, 50);
  assert.equal(produce.wastePct, 4.17);
  assert.equal(produce.afterWasteProfit, 55);
  assert.equal(produce.afterWasteMarginPct, 45.83);
  const kitchen = departmentProfitability(
    {
      id: 'kitchen',
      label: 'Kitchen',
      sales: 80,
      marginSales: 80,
      cogs: 10,
      discardDollars: 2.5,
      scrapDollars: 3.5,
    },
    200
  );
  assert.equal(kitchen.salesSharePct, 40);
  assert.equal(kitchen.marginPct, 87.5);
  assert.equal(kitchen.wasteCost, 6);
  assert.equal(kitchen.wastePct, 7.5);
  assert.equal(kitchen.afterWasteProfit, 64);
  assert.equal(kitchen.afterWasteMarginPct, 80);
  const zeroSales = departmentProfitability(
    {
      id: 'produce',
      label: 'Produce',
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 1,
      scrapDollars: 0,
    },
    0
  );
  assert.equal(zeroSales.marginPct, null);
  assert.equal(zeroSales.wastePct, null);
});

test('mergeDepartmentStatsRows ordering and deli row', () => {
  const rows = mergeDepartmentStatsRows(
    [{ id: 'DELI', label: 'Deli', sales: 5, marginSales: 5, cogs: 2 }],
    [{ id: 'kitchen', label: 'Kitchen', discardDollars: 0, scrapDollars: 4 }]
  );
  assert.equal(rows[0].id, 'produce');
  assert.equal(rows[1].id, 'grocery');
  assert.equal(rows[2].id, 'kitchen');
  assert.equal(rows[2].scrapDollars, 4);
  assert.equal(rows.some((r) => r.id === 'DELI'), true);
});

test('formatStatsPct boundaries', () => {
  assert.equal(formatStatsPct(null), '—');
  assert.equal(formatStatsPct(1500), '>999%');
  assert.equal(formatStatsPct(-1440.5), '<−999%');
});

test('pilot sales threshold constant', () => {
  assert.equal(PILOT_SALES_THRESHOLD, 1000);
});