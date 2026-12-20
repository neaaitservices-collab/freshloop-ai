import assert from 'node:assert/strict';
import test from 'node:test';
import {
  departmentProfitability,
  mergeDepartmentStatsRows,
} from '@/lib/domains/stats/adminStatsProfitability';
import {
  STORE_TOTAL_DEPARTMENT_ID,
  departmentListHeadline,
  departmentListSubtitle,
  departmentModalModel,
  storeTotalProfitability,
} from '@/lib/domains/stats/adminStatsDepartmentList';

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
const rows = rowsIn.map((row) => departmentProfitability(row, 200));

test('department list headline and subtitle for normal rows', () => {
  const produce = rows.find((row) => row.id === 'produce')!;
  const kitchen = rows.find((row) => row.id === 'kitchen')!;
  const grocery = rows.find((row) => row.id === 'grocery')!;

  assert.equal(departmentListSubtitle(produce, 'usd', true), 'Sales $120.00 · Waste $5.00');
  assert.equal(departmentListHeadline(produce, 'usd', true), '$55.00');
  assert.equal(departmentListSubtitle(produce, 'pct', true), 'Sales 60.0% · Waste 4.2%');
  assert.equal(departmentListHeadline(produce, 'pct', true), '45.8%');

  assert.equal(departmentListSubtitle(kitchen, 'usd', true), 'Sales $80.00 · Waste $6.00');
  assert.equal(departmentListHeadline(kitchen, 'usd', true), '$64.00');
  assert.equal(departmentListSubtitle(kitchen, 'pct', true), 'Sales 40.0% · Waste 7.5%');
  assert.equal(departmentListHeadline(kitchen, 'pct', true), '80.0%');

  assert.equal(departmentListSubtitle(grocery, 'usd', true), 'No sales or waste');
  assert.equal(departmentListHeadline(grocery, 'usd', true), '$0.00');
  assert.equal(departmentListHeadline(grocery, 'pct', true), '—');
});

test('department list edge rows scrap-only and sales unavailable', () => {
  const scrapOnly = departmentProfitability(
    {
      id: 'kitchen',
      label: 'Kitchen',
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 0,
      scrapDollars: 1.3,
    },
    200
  );
  assert.equal(departmentListSubtitle(scrapOnly, 'usd', true), 'Scrap $1.30');
  assert.equal(departmentListHeadline(scrapOnly, 'usd', true), '−$1.30');
  assert.equal(departmentListSubtitle(scrapOnly, 'pct', true), 'Scrap —');
  assert.equal(departmentListHeadline(scrapOnly, 'pct', true), '—');

  const fallback = departmentProfitability(
    {
      id: 'produce',
      label: 'Produce',
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 10.82,
      scrapDollars: 0,
    },
    200
  );
  assert.equal(departmentListSubtitle(fallback, 'usd', false), 'Waste $10.82');
  assert.equal(departmentListHeadline(fallback, 'usd', false), '—');
  assert.equal(departmentListHeadline(fallback, 'pct', false), '—');
});

test('storeTotalProfitability aggregates rows', () => {
  const total = storeTotalProfitability(rows, 200);
  assert.equal(total.id, STORE_TOTAL_DEPARTMENT_ID);
  assert.equal(total.sales, 200);
  assert.equal(total.grossProfit, 130);
  assert.equal(total.discardCost, 7.5);
  assert.equal(total.scrapCost, 3.5);
  assert.equal(total.wasteCost, 11);
  assert.equal(total.afterWasteProfit, 119);
  assert.equal(total.salesSharePct, 100);
  assert.equal(total.marginPct, 65);
  assert.equal(total.wastePct, 5.5);
  assert.equal(total.afterWasteMarginPct, 59.5);
  assert.equal(
    total.wasteCost,
    rows.reduce((sum, row) => sum + row.wasteCost, 0)
  );
  assert.equal(storeTotalProfitability(rows, 0).salesSharePct, null);
  assert.equal(storeTotalProfitability([], 200).sales, 0);
  assert.equal(storeTotalProfitability([], 200).marginPct, null);

  assert.equal(departmentListSubtitle(total, 'usd', true), 'Sales $200.00 · Waste $11.00');
  assert.equal(departmentListHeadline(total, 'usd', true), '$119.00');
  assert.equal(departmentListSubtitle(total, 'pct', true), 'Sales 100.0% · Waste 5.5%');
  assert.equal(departmentListHeadline(total, 'pct', true), '59.5%');
});

test('departmentModalModel fields', () => {
  const produce = rows.find((row) => row.id === 'produce')!;
  const kitchen = rows.find((row) => row.id === 'kitchen')!;
  const produceModel = departmentModalModel({
    row: produce,
    periodLabel: 'Apr 4',
    salesAvailable: true,
  });
  assert.equal(produceModel.eyebrow, 'DEPARTMENT STATS');
  assert.equal(produceModel.title, 'Produce');
  assert.equal(produceModel.subtitle, 'Apr 4 · 60.0% of store sales');
  assert.equal(produceModel.salesUsd, '$120.00');
  assert.equal(produceModel.salesSub, '60.0% of store');
  assert.equal(produceModel.marginPct, '50.0%');
  assert.equal(produceModel.marginSub, '$60.00 gross profit');
  assert.deepEqual(produceModel.knownWaste, { usd: '$5.00', pct: '4.2%' });
  assert.deepEqual(produceModel.discard, { usd: '$5.00', pct: '4.2%' });
  assert.deepEqual(produceModel.scrap, { usd: '$0.00', pct: '0.0%' });
  assert.deepEqual(produceModel.afterWaste, { usd: '$55.00', pct: '45.8%' });

  const total = storeTotalProfitability(rows, 200);
  const totalModel = departmentModalModel({
    row: total,
    periodLabel: 'Apr 4',
    salesAvailable: true,
  });
  assert.equal(totalModel.subtitle, 'Apr 4 · 100.0% of store sales');
  assert.equal(totalModel.marginPct, '65.0%');
  assert.deepEqual(totalModel.discard, { usd: '$7.50', pct: '3.8%' });
  assert.deepEqual(totalModel.scrap, { usd: '$3.50', pct: '1.8%' });
  assert.deepEqual(totalModel.afterWaste, { usd: '$119.00', pct: '59.5%' });

  const fallback = departmentProfitability(
    {
      id: 'produce',
      label: 'Produce',
      sales: 0,
      marginSales: 0,
      cogs: 0,
      discardDollars: 10.82,
      scrapDollars: 0,
    },
    200
  );
  const fallbackModel = departmentModalModel({
    row: fallback,
    periodLabel: 'Apr 4',
    salesAvailable: false,
  });
  assert.equal(fallbackModel.subtitle, 'Apr 4');
  assert.equal(fallbackModel.salesUsd, '—');
  assert.equal(fallbackModel.marginSub, '—');
  assert.deepEqual(fallbackModel.knownWaste, { usd: '$10.82', pct: '—' });
  assert.deepEqual(fallbackModel.afterWaste, { usd: '—', pct: '—' });

  const kitchenModel = departmentModalModel({
    row: kitchen,
    periodLabel: 'Apr 4',
    salesAvailable: true,
  });
  const parseUsd = (value: string) => Number(value.replace(/[^0-9.-]+/g, ''));
  assert.equal(
    parseUsd(kitchenModel.discard.usd) + parseUsd(kitchenModel.scrap.usd),
    parseUsd(kitchenModel.knownWaste.usd)
  );
});