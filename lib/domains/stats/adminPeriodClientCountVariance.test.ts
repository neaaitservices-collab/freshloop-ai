import assert from 'node:assert/strict';
import test from 'node:test';
import { createPeriodLoader } from '@/lib/domains/stats/adminPeriodClient';

const FIGURES = {
  rescuedValue: 1,
  lostValue: 3,
  scrapDollars: 1.5,
  scrapBuckets: 1,
  sales: 20,
  productionTransfersAtCost: 40,
  wasteByDepartment: [] as const,
  marginPct: 32.5,
  marginSales: 400,
};

function jsonResponse(period: object, status = 200) {
  return new Response(JSON.stringify({ success: true, period }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('count variance fields round-trip through createPeriodLoader', async () => {
  const fetchImpl: typeof fetch = async () =>
    jsonResponse({ ...FIGURES, countLossDollars: 12.5, countGainDollars: 4 });
  const loader = createPeriodLoader(fetchImpl);
  const result = await loader.load('day');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.figures.countLossDollars, 12.5);
    assert.equal(result.figures.countGainDollars, 4);
  }
});

test('missing count variance fields parse as null', async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse({ ...FIGURES });
  const loader = createPeriodLoader(fetchImpl);
  const result = await loader.load('day');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.figures.countLossDollars, null);
    assert.equal(result.figures.countGainDollars, null);
  }
});

test('non-finite count variance rejects the period payload', async () => {
  const fetchImpl: typeof fetch = async () =>
    jsonResponse({ ...FIGURES, countLossDollars: 'not-a-number', countGainDollars: 0 });
  const loader = createPeriodLoader(fetchImpl);
  const result = await loader.load('day');
  assert.equal(result.ok, false);
});