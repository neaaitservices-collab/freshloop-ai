import assert from 'node:assert/strict';
import test from 'node:test';
import { createPeriodLoader } from '@/lib/domains/stats/adminPeriodClient';
import { foldSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import { foldWasteByDepartment, foldWasteSplitByDepartment } from '@/lib/domains/stats/adminWasteByDepartment';
import { orderedDepartmentTotals } from '@/lib/domains/executive/roiMath';
import { scrapBucketInputsFromSettings } from '@/lib/domains/stats/scrapBucketEconomics';

const pricing = scrapBucketInputsFromSettings({
  scrapBucketVolumeL: 20,
  estimatedWeightPerLiterKg: 0.65,
  defaultScrapCostPerKg: 3.5,
});

const GROUPS = [
  { department: 'PRODUCE', kitchen: 0, discard_cents: 500, scrap_cents: 0, fallback_buckets: 0 },
  { department: 'GROCERY', kitchen: 0, discard_cents: 300, scrap_cents: 0, fallback_buckets: 0 },
  { department: 'PRODUCE', kitchen: 1, discard_cents: 250, scrap_cents: 0, fallback_buckets: 0 },
  { department: 'PRODUCE', kitchen: 1, discard_cents: 0, scrap_cents: 350, fallback_buckets: 0 },
  { department: 'GROCERY', kitchen: 1, discard_cents: 0, scrap_cents: 0, fallback_buckets: 2 },
] as const;

test('foldWasteSplitByDepartment reconciles with foldWasteByDepartment totals', () => {
  const legacy = foldWasteByDepartment(GROUPS, pricing);
  const split = foldWasteSplitByDepartment(GROUPS, pricing);
  const legacyRows = orderedDepartmentTotals(legacy);
  const splitRows = orderedDepartmentTotals(
    new Map([...split.entries()].map(([id, v]) => [id, { label: v.label, cents: v.cents }]))
  );
  for (const row of legacyRows) {
    const match = splitRows.find((r) => r.id === row.id);
    assert.ok(match);
    assert.equal(match.amount, row.amount);
    const splitEntry = split.get(row.id);
    assert.ok(splitEntry);
    assert.equal(
      Number((splitEntry.discardCents / 100 + splitEntry.scrapCents / 100).toFixed(2)),
      row.amount
    );
  }
  const kitchen = split.get('kitchen');
  assert.ok(kitchen);
  assert.ok(kitchen.scrapCents > 0);
  assert.equal(split.get('produce')?.scrapCents ?? 0, 0);
});

test('foldSalesMarginByDepartment buckets kitchen prep sales', () => {
  const rows = foldSalesMarginByDepartment([
    { department: 'PRODUCE', kitchen: 0, sales_cents: 1000, margin_cents: 1000, cogs_cents: 400 },
    { department: 'PRODUCE', kitchen: 1, sales_cents: 500, margin_cents: 0, cogs_cents: 0 },
  ]);
  const produce = rows.find((r) => r.id === 'produce');
  const kitchen = rows.find((r) => r.id === 'kitchen');
  assert.equal(produce?.sales, 10);
  assert.equal(produce?.marginSales, 10);
  assert.equal(kitchen?.sales, 5);
  assert.equal(kitchen?.marginSales, 0);
  const totalSales = rows.reduce((s, r) => s + r.sales, 0);
  assert.equal(totalSales, 15);
});

test('statsByDepartment round-trip through createPeriodLoader', async () => {
  const base = {
    rescuedValue: 1,
    lostValue: 1,
    scrapDollars: 0,
    scrapBuckets: 0,
    sales: 10,
    productionTransfersAtCost: 0,
    wasteByDepartment: [] as const,
    marginPct: null,
    marginSales: 0,
    countLossDollars: null,
    countGainDollars: null,
  };
  const withDept = {
    ...base,
    statsByDepartment: [
      {
        id: 'produce',
        label: 'Produce',
        sales: 10,
        marginSales: 10,
        cogs: 5,
        discardDollars: 1,
        scrapDollars: 0,
      },
    ],
  };
  const loaderWith = createPeriodLoader(async () =>
    new Response(JSON.stringify({ success: true, period: withDept }), {
      headers: { 'content-type': 'application/json' },
    })
  );
  const ok = await loaderWith.load('day');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.ok(ok.figures.statsByDepartment);
    assert.equal(ok.figures.statsByDepartment?.[0]?.id, 'produce');
  }
  const loaderWithout = createPeriodLoader(async () =>
    new Response(JSON.stringify({ success: true, period: base }), {
      headers: { 'content-type': 'application/json' },
    })
  );
  const bare = await loaderWithout.load('day');
  assert.equal(bare.ok, true);
  if (bare.ok) {
    assert.equal('statsByDepartment' in bare.figures, false);
  }
  const loaderBad = createPeriodLoader(async () =>
    new Response(
      JSON.stringify({
        success: true,
        period: {
          ...base,
          statsByDepartment: 'not-an-array',
        },
      }),
      { headers: { 'content-type': 'application/json' } }
    )
  );
  const bad = await loaderBad.load('day');
  assert.equal(bad.ok, false);
  const loaderDrop = createPeriodLoader(async () =>
    new Response(
      JSON.stringify({
        success: true,
        period: {
          ...base,
          statsByDepartment: [{ id: 'produce', label: 'Produce', sales: 'nope' }],
        },
      }),
      { headers: { 'content-type': 'application/json' } }
    )
  );
  const dropped = await loaderDrop.load('day');
  assert.equal(dropped.ok, true);
  if (dropped.ok) {
    assert.deepEqual(dropped.figures.statsByDepartment, []);
  }
});