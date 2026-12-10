import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPeriodLoad,
  createPeriodLoader,
  figuresForSelectedPreset,
} from '@/lib/domains/stats/adminPeriodClient';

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

test('a period with no priced sales stays null instead of $0', async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse({ ...FIGURES, sales: null });
  const loader = createPeriodLoader(fetchImpl);
  const result = await loader.load('day');
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.figures.sales, null);
});

test('period fetch asks only for period figures and ignores a stale response', async () => {
  const urls: string[] = [];
  let releaseDay: () => void = () => {};
  const dayGate = new Promise<void>((resolve) => {
    releaseDay = resolve;
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    urls.push(url);
    assert.equal(url.includes('scope=period'), true);
    assert.equal(url.includes('inventory'), false);
    if (url.includes('preset=day')) {
      await dayGate;
      if (init?.signal?.aborted) {
        const aborted = new Error('aborted');
        aborted.name = 'AbortError';
        throw aborted;
      }
    }
    const rescuedValue = url.includes('preset=week') ? 7 : 1;
    return jsonResponse({ ...FIGURES, rescuedValue });
  };

  const loader = createPeriodLoader(fetchImpl);
  const first = loader.load('day');
  const second = loader.load('week');
  releaseDay();
  const [stale, current] = await Promise.all([first, second]);

  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.aborted, true);
  assert.equal(current.ok, true);
  if (current.ok) {
    assert.equal(current.preset, 'week');
    assert.equal(current.figures.rescuedValue, 7);
    assert.equal('inventoryValue' in current.figures, false);
  }

  const cached = await loader.load('week');
  assert.equal(cached.ok, true);
  if (cached.ok) assert.equal(cached.figures.rescuedValue, 7);
  assert.equal(urls.length, 2);
});

test('prefetch does not cancel the period request already in flight', async () => {
  let releaseDay: () => void = () => {};
  const dayGate = new Promise<void>((resolve) => {
    releaseDay = resolve;
  });
  let dayAborted = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('preset=day')) {
      init?.signal?.addEventListener('abort', () => {
        dayAborted = true;
      });
      await dayGate;
    }
    return jsonResponse({ ...FIGURES, rescuedValue: 4 });
  };

  const loader = createPeriodLoader(fetchImpl);
  const pending = loader.load('day');
  await loader.prefetch('month');
  assert.equal(dayAborted, false);
  releaseDay();
  const result = await pending;
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.figures.rescuedValue, 4);
  assert.equal(loader.peek('month')?.rescuedValue, 4);
});

test('a failed newer load does not keep the previous period under the new chip', async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('preset=day')) {
      return new Response(
        JSON.stringify({ success: false, error: 'Could not refresh dashboard stats.' }),
        { status: 500, headers: { 'content-type': 'application/json' } }
      );
    }
    return jsonResponse({ ...FIGURES, rescuedValue: 7 });
  };

  const loader = createPeriodLoader(fetchImpl);
  const week = await loader.load('week');
  assert.equal(week.ok, true);
  if (!week.ok) return;
  const day = await loader.load('day');
  assert.equal(day.ok, false);
  if (!day.ok) assert.equal(day.aborted, false);
  if (!day.ok && !day.aborted) assert.match(day.error, /Could not refresh dashboard stats/);

  const previous = { preset: week.preset, figures: week.figures };
  const applied = applyPeriodLoad('day', previous, day);
  assert.equal(applied.ignored, false);
  assert.equal(applied.figures, null);
  assert.equal(applied.error, 'Could not refresh dashboard stats.');
  assert.equal(figuresForSelectedPreset('day', applied.figures), null);
  assert.equal(figuresForSelectedPreset('day', previous), null);
  assert.equal(figuresForSelectedPreset('week', previous)?.rescuedValue, 7);
});

test('the period cache misses after Toronto midnight', async () => {
  let now = new Date('2026-06-15T03:30:00.000Z');
  let calls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    calls += 1;
    const url = String(input);
    assert.equal(url.includes('scope=period'), true);
    assert.equal(url.includes('from=2026-06-01'), true);
    assert.equal(url.includes('to=2026-06-10'), true);
    assert.equal(url.includes('preset='), false);
    return jsonResponse(FIGURES);
  };
  const loader = createPeriodLoader(fetchImpl, () => now);
  const request = { from: '2026-06-01', to: '2026-06-10' };
  const first = await loader.load(request);
  const second = await loader.load(request);
  assert.equal(calls, 1);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(loader.peek(request)?.sales, FIGURES.sales);

  now = new Date('2026-06-15T04:30:00.000Z');
  const third = await loader.load(request);
  assert.equal(calls, 2);
  assert.equal(third.ok, true);

  const todayNow = new Date('2026-03-08T03:30:00.000Z');
  let todayCalls = 0;
  const todayFetch: typeof fetch = async (input) => {
    todayCalls += 1;
    assert.equal(String(input).includes('preset=today'), true);
    return jsonResponse({ ...FIGURES, rescuedValue: todayCalls });
  };
  let clock = todayNow;
  const todayLoader = createPeriodLoader(todayFetch, () => clock);
  await todayLoader.load('today');
  await todayLoader.load('today');
  assert.equal(todayCalls, 1);
  clock = new Date('2026-03-08T05:30:00.000Z');
  const rolled = await todayLoader.load('today');
  assert.equal(todayCalls, 2);
  assert.equal(rolled.ok, true);
  if (rolled.ok) assert.equal(rolled.figures.rescuedValue, 2);

  const inverted = await todayLoader.load({ from: '2026-06-10', to: '2026-06-01' });
  assert.equal(inverted.ok, false);
  if (!inverted.ok) assert.equal(inverted.aborted, false);
});

test('a period payload that includes inventory value is ignored', async () => {
  const fetchImpl: typeof fetch = async () =>
    jsonResponse({
      ...FIGURES,
      inventoryValue: 99,
    });
  const result = await createPeriodLoader(fetchImpl).load('month');
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.aborted, false);
});
