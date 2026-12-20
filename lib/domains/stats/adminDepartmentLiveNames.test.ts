import assert from 'node:assert/strict';
import test from 'node:test';
import { scrapBucketInputsFromSettings } from '@/lib/domains/stats/scrapBucketEconomics';
import { foldWasteByDepartment } from '@/lib/domains/stats/adminWasteByDepartment';
import { foldSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';

const pricing = scrapBucketInputsFromSettings({
  scrapBucketVolumeL: 20,
  estimatedWeightPerLiterKg: 1,
  defaultScrapCostPerKg: 1,
});

test('unified departments: waste fold custom code row uses live name', () => {
  const names = new Map([['FRESH_MEALS', 'Fresh Meals and Salads']]);
  const folded = foldWasteByDepartment(
    [
      {
        department: 'FRESH_MEALS',
        kitchen: 0,
        discard_cents: 100,
        scrap_cents: 0,
        fallback_buckets: 0,
      },
    ],
    pricing,
    names
  );
  const row = [...folded.values()].find((entry) => entry.label === 'Fresh Meals and Salads');
  assert.ok(row);
});

test('unified departments: waste fold built-in-only input unchanged label bucket', () => {
  const folded = foldWasteByDepartment(
    [
      {
        department: 'PRODUCE',
        kitchen: 0,
        discard_cents: 50,
        scrap_cents: 0,
        fallback_buckets: 0,
      },
    ],
    pricing
  );
  const produce = [...folded.values()].find((entry) => entry.label === 'Produce');
  assert.ok(produce);
});

test('unified departments: sales-margin fold custom code uses live name', () => {
  const names = new Map([['FRESH_MEALS', 'Fresh Meals and Salads']]);
  const folded = foldSalesMarginByDepartment(
    [
      {
        department: 'FRESH_MEALS',
        kitchen: 0,
        sales_cents: 1000,
        margin_cents: 600,
        cogs_cents: 400,
      },
    ],
    names
  );
  const row = folded.find((entry) => entry.label === 'Fresh Meals and Salads');
  assert.ok(row);
});