import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { foldSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import { foldWasteByDepartment } from '@/lib/domains/stats/adminWasteByDepartment';
import {
  buildCogsByItemBreakdown,
  buildCountVarianceByItemBreakdown,
  buildInventoryByItemBreakdown,
  buildKnownWasteByItemBreakdown,
  readStatsItemBreakdown,
} from '@/lib/domains/stats/statsItemBreakdowns';
import { scrapTotalsForBucketCount, type ScrapBucketInputs } from '@/lib/domains/stats/scrapBucketEconomics';
import { fromCents, toCents } from '@/lib/utils/money';

const pricing: ScrapBucketInputs = {
  volumeL: 20,
  densityKgPerL: 0.65,
  costPerKg: 3.5,
};

test('buildCogsByItemBreakdown groups, sorts, unit cost, reconciles COGS cents', () => {
  const rows = [
    { productId: 'a', productName: 'Alpha', unitType: 'KG', qty: 2, cogsCents: 500 },
    { productId: 'b', productName: 'Beta', unitType: 'UNIT', qty: 3, cogsCents: 900 },
    { productId: 'c', productName: 'Zero', unitType: null, qty: 0, cogsCents: 0 },
  ];
  const rolledCogsCents = rows.reduce((sum, row) => sum + Math.round(row.cogsCents), 0);
  const deptCogsCents = toCents(
    foldSalesMarginByDepartment([
      { department: 'GROCERY', kitchen: 0, sales_cents: rolledCogsCents + 600, margin_cents: 600, cogs_cents: rolledCogsCents },
    ])[0]?.cogs ?? 0
  );
  const breakdown = buildCogsByItemBreakdown(rows);
  assert.equal(breakdown.items[0]?.name, 'Beta');
  assert.equal(breakdown.items[0]?.amount, 9);
  assert.equal(breakdown.items[1]?.unitCost, 2.5);
  const itemCents = breakdown.items.reduce((sum, row) => sum + toCents(row.amount), 0);
  assert.equal(itemCents, rolledCogsCents);
  assert.equal(breakdown.total, fromCents(itemCents));
  assert.equal(itemCents, deptCogsCents);
});

test('buildKnownWasteByItemBreakdown discard, scrap buckets, reconciles waste total', () => {
  const fallbackPerBucket = scrapTotalsForBucketCount(1, pricing).totalDollars;
  const raw = [
    {
      productId: 'p1',
      productName: 'Apples',
      unitType: 'KG',
      discardQty: 2,
      discardCents: 400,
      scrapCents: 0,
      fallbackBuckets: 0,
      scrapBucketCount: 0,
    },
    {
      productId: 'p2',
      productName: 'Kitchen trim',
      unitType: null,
      discardQty: 0,
      discardCents: 0,
      scrapCents: 150,
      fallbackBuckets: 0,
      scrapBucketCount: 2,
    },
    {
      productId: null,
      productName: null,
      unitType: null,
      discardQty: 0,
      discardCents: 0,
      scrapCents: 0,
      fallbackBuckets: 1,
      scrapBucketCount: 1,
    },
  ];
  const breakdown = buildKnownWasteByItemBreakdown(raw, fallbackPerBucket);
  const wasteGroups = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      discard_cents: 400,
      scrap_cents: 150,
      fallback_buckets: 1,
    },
  ];
  const wasteTotalCents = [...foldWasteByDepartment(wasteGroups, pricing).values()].reduce(
    (sum, row) => sum + row.cents,
    0
  );
  assert.ok(breakdown.items.some((row) => row.name === 'Apples' && row.kind === 'discard'));
  assert.ok(breakdown.items.some((row) => row.name === 'Scrap buckets' && row.kind === 'scrap'));
  assert.equal(
    breakdown.items.reduce((sum, row) => sum + toCents(row.amount), 0),
    wasteTotalCents
  );
});

test('buildCountVarianceByItemBreakdown signed amounts, abs sort, reconciles net variance', () => {
  const breakdown = buildCountVarianceByItemBreakdown([
    { productId: 'a', productName: 'Small gain', unitType: 'UNIT', varianceQty: 1, amountCents: 100 },
    { productId: 'b', productName: 'Big loss', unitType: 'KG', varianceQty: -3, amountCents: -900 },
    { productId: 'c', productName: 'Tiny loss', unitType: null, varianceQty: -1, amountCents: -50 },
  ]);
  assert.equal(breakdown.items[0]?.name, 'Big loss');
  assert.equal(breakdown.items[0]?.amount, -9);
  const netCents = 100 - 900 - 50;
  assert.equal(breakdown.items.reduce((sum, row) => sum + toCents(row.amount), 0), netCents);
  assert.equal(breakdown.total, fromCents(netCents));
});

test('buildInventoryByItemBreakdown skips zero on-hand, cost fallback, reconciles value', () => {
  const raw = [
    { productId: 'a', productName: 'Stocked', unitType: 'UNIT', onHand: 4, unitCost: 2.5 },
    { productId: 'b', productName: 'Empty', unitType: 'UNIT', onHand: 0, unitCost: 5 },
    { productId: 'c', productName: 'Std cost', unitType: 'KG', onHand: 2, unitCost: 1.25 },
  ];
  const breakdown = buildInventoryByItemBreakdown(raw);
  assert.equal(breakdown.items.length, 2);
  assert.equal(breakdown.items[0]?.name, 'Stocked');
  const expected = 4 * 2.5 + 2 * 1.25;
  assert.equal(breakdown.total, Number(expected.toFixed(2)));
});

test('readStatsItemBreakdown handles undefined, null, and malformed input', () => {
  assert.equal(readStatsItemBreakdown(undefined), undefined);
  assert.equal(readStatsItemBreakdown(null), null);
  assert.equal(readStatsItemBreakdown({}), null);
  assert.equal(readStatsItemBreakdown({ total: 1, items: [{ id: '', name: 'x', qty: 1, amount: 1 }] }), null);
  const ok = readStatsItemBreakdown({
    total: 5,
    items: [{ id: 'a', name: 'A', unitType: null, qty: 2, unitCost: 2.5, amount: 5 }],
  });
  assert.ok(ok);
  assert.equal(ok?.items[0]?.name, 'A');
});

test('source guard: AdminStatsReportView wires item breakdown rows', () => {
  const src = readFileSync('components/features/admin/AdminStatsReportView.tsx', 'utf8');
  assert.match(src, /row\.key === 'cogs' && cogsByItem/);
  assert.match(src, /row\.key === 'knownWaste' && knownWasteByItem/);
  assert.match(src, /row\.key === 'netCountVariance' && countVarianceByItem/);
  assert.match(src, /item\.key === 'inventory' && inventoryByItem/);
  assert.match(src, /AdminStatsItemBreakdownPnlRow/);
});

test('source guard: AdminStats.tsx no longer renders MarginHeadlineCard', () => {
  const stats = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.equal(stats.includes('MarginHeadlineCard'), false);
});