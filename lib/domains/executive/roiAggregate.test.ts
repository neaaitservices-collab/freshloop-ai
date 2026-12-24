import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { foldSales, foldWaste } from '@/lib/domains/executive/roiAggregate';
import { defaultScrapPricing } from '@/lib/domains/executive/roiMath';
import { scrapTotalsForBucketCount } from '@/lib/domains/stats/scrapBucketEconomics';
import { toCents } from '@/lib/utils/money';

const pricing = defaultScrapPricing();

test('waste dollars come from SQL on Unit_Cost_At_Time; the loader does not pull every row in JS', () => {
  const aggregate = readFileSync('lib/domains/executive/roiAggregate.ts', 'utf8');
  const wasteStart = aggregate.indexOf('prisma.$queryRaw<WasteGroup[]>');
  const wasteEnd = aggregate.indexOf('prisma.$queryRaw<SaleGroup[]>');
  assert.ok(wasteStart !== -1 && wasteEnd > wasteStart);
  const wasteQuery = aggregate.slice(wasteStart, wasteEnd);
  assert.match(wasteQuery, /Unit_Cost_At_Time/);
  assert.match(wasteQuery, /\$queryRaw/);
  assert.match(wasteQuery, /GROUP BY/);
  assert.doesNotMatch(wasteQuery, /inventory_lots/);
  assert.match(aggregate, /inventory_lots/);
  const margin = readFileSync('lib/domains/stats/adminSalesMargin.ts', 'utf8');
  const cogsLotSql = readFileSync('lib/domains/stats/cogsLotSql.ts', 'utf8');
  assert.doesNotMatch(margin, /findMany/);
  assert.match(cogsLotSql, /inventory_lots/);
  assert.match(margin, /cogsLotLateralSql/);
});

test('foldWaste prices discards from summed ledger cents, not lots', () => {
  const figure = foldWaste(
    [
      {
        period: 'current',
        day: '2026-11-03',
        department: 'PRODUCE',
        kitchen: 0,
        discard_cents: 500,
        omitted: 0,
        scrap_cents: 0,
        fallback_buckets: 0,
      },
    ],
    'current',
    true,
    pricing
  );
  assert.equal(figure.ok, true);
  if (figure.ok) {
    assert.equal(figure.amount, 5);
    assert.equal(figure.omitted, 0);
    assert.equal(figure.byDept.get('produce')?.cents, 500);
  }
});

test('foldWaste falls back to current bucket $ when scrap has no estimatedDollars', () => {
  const bucketDollars = scrapTotalsForBucketCount(1, pricing).totalDollars;
  const figure = foldWaste(
    [
      {
        period: 'current',
        day: '2026-11-04',
        department: 'GROCERY',
        kitchen: 1,
        discard_cents: 0,
        omitted: 0,
        scrap_cents: 0,
        fallback_buckets: 1,
      },
    ],
    'current',
    true,
    pricing
  );
  assert.equal(figure.ok, true);
  if (figure.ok) {
    assert.equal(figure.amount, bucketDollars);
    assert.equal(figure.byDept.get('kitchen')?.cents, toCents(bucketDollars));
  }
});

test('foldWaste prefers stored scrap dollars over bucket fallback', () => {
  const figure = foldWaste(
    [
      {
        period: 'prior',
        day: '2026-10-28',
        department: 'PRODUCE',
        kitchen: 1,
        discard_cents: 0,
        omitted: 0,
        scrap_cents: 3900,
        fallback_buckets: 0,
      },
    ],
    'prior',
    true,
    pricing
  );
  assert.equal(figure.ok, true);
  if (figure.ok) assert.equal(figure.amount, 39);
});

test('foldSales rolls up grouped sale cents for one period', () => {
  const current = foldSales(
    [{ period: 'current', gross_cents: 50_000, margin_cents: 50_000, cogs_cents: 20_000, omitted: 1 }],
    'current'
  );
  assert.equal(current.gross, 500);
  assert.equal(current.marginRevenue, 500);
  assert.equal(current.cogs, 200);
  assert.equal(current.omitted, 1);
  const prior = foldSales([], 'prior');
  assert.equal(prior.gross, 0);
  assert.equal(prior.omitted, 0);
});