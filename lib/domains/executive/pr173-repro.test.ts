import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoiView } from '@/lib/domains/executive/roiView';
import { roiPeriodRange } from '@/lib/domains/executive/roiPeriod';
import type { RoiLot, RoiSaleRow, RoiWasteRow } from '@/lib/domains/executive/roiMath';
import { calendarDaysInclusive, torontoYmd } from '@/lib/domains/stats/storeTime';

const now = new Date('2026-11-28T21:00:00Z');
const w = roiPeriodRange('30d', now);
const curAt = new Date(w.current.startUtc.getTime() + 86400000 * 5).toISOString();
const priorAt = new Date(w.prior.startUtc.getTime() + 86400000 * 5).toISOString();
const base = {
  preset: '30d' as const,
  current: w.current,
  prior: w.prior,
  laborEntries: {},
  laborRate: 17.6,
  monthlyCost: 180,
  wasteGoalPct: 2.5,
};
const sales: RoiSaleRow[] = [curAt, priorAt].map((at) => ({
  at,
  qtyChange: -100,
  realizedLineRevenue: 500,
  transactionType: 'POS_Sale',
  fromLocation: 'Retail_Floor',
  productId: 'A',
}));
const lotA: RoiLot = {
  productId: 'A',
  location: 'Retail_Floor',
  unitCost: 2,
  qtyRemaining: 50,
  expirationAt: null,
  receivedAt: '2026-10-01T00:00:00.000Z',
};

test('R1: discarding the last of a lot (lot now 0) blanks every waste KPI', () => {
  const waste: RoiWasteRow[] = [
    {
      at: priorAt,
      qty: 10,
      fromLocation: 'Retail_Floor',
      referenceId: null,
      notes: 'Discarded',
      department: 'PRODUCE',
      productId: 'A',
    },
    {
      at: curAt,
      qty: 4,
      fromLocation: 'Retail_Floor',
      referenceId: null,
      notes: 'Discarded',
      department: 'PRODUCE',
      productId: 'B',
    }, // B lot fully discarded
  ];
  const v = buildRoiView({ ...base, waste, sales, lots: [lotA] });
  console.log('R1', JSON.stringify(v.cards.map((c) => c.id + '=' + c.value)), v.trend.ok, v.departments.ok);
  const saved = v.cards.find((c) => c.id === 'saved')!;
  assert.notEqual(saved.value, '—');
  assert.match(saved.detail, /2 waste lines left out/);
  assert.equal(v.trend.ok, true);
  assert.equal(v.departments.ok, true);
});

test('R2: one sold-through product blanks store margin', () => {
  const s2 = [...sales, { ...sales[0], productId: 'C' }];
  const v = buildRoiView({ ...base, waste: [], sales: s2, lots: [lotA] });
  const margin = v.cards.find((c) => c.id === 'margin')!;
  console.log('R2', JSON.stringify(margin));
  assert.equal(margin.value, '60.0%');
  assert.match(margin.detail, /1 sale line left out/);
});

test('R3: prior-period waste is priced at todays lot cost, not the cost when discarded', () => {
  const waste: RoiWasteRow[] = [
    {
      at: priorAt,
      qty: 10,
      fromLocation: 'Retail_Floor',
      referenceId: null,
      notes: 'x',
      department: 'PRODUCE',
      productId: 'A',
      unitCostAtTime: 5,
    },
    {
      at: curAt,
      qty: 10,
      fromLocation: 'Retail_Floor',
      referenceId: null,
      notes: 'x',
      department: 'PRODUCE',
      productId: 'A',
      unitCostAtTime: 2,
    },
  ];
  // Prior discard was written at $5/unit (Unit_Cost_At_Time); today's open lot costs $2.
  const v = buildRoiView({ ...base, waste, sales, lots: [lotA] });
  const saved = v.cards.find((c) => c.id === 'saved')!;
  console.log('R3', saved.value, '(ledger would give $0.00 drop, prior $50 vs current $20 if costs differ)');
  assert.equal(saved.value, '$30.00');
});

test('R4: legacy plain-text scrap row blanks the page', () => {
  const waste: RoiWasteRow[] = [
    {
      at: priorAt,
      qty: 0,
      fromLocation: 'Kitchen_Prep',
      referenceId: null,
      notes: 'Volumetric scrap 1 cubeta',
      department: 'PRODUCE',
      productId: 'A',
    },
  ];
  const v = buildRoiView({ ...base, waste, sales, lots: [lotA] });
  const saved = v.cards.find((c) => c.id === 'saved')!;
  console.log('R4', saved.detail);
  assert.equal(saved.value, '$45.50');
  assert.equal(v.trend.ok, true);
  assert.equal(v.departments.ok, true);
});

test('R5: 90d scale timing', () => {
  const r = roiPeriodRange('90d', now);
  const span = r.current.endUtc.getTime() - r.prior.startUtc.getTime();
  const nP = Number(process.env.NP ?? 2000);
  const lots: RoiLot[] = [];
  for (let p = 0; p < nP; p++) {
    for (let k = 0; k < 2; k++) {
      lots.push({
        productId: 'P' + p,
        location: 'Retail_Floor',
        unitCost: 1 + k,
        qtyRemaining: 5,
        expirationAt: null,
        receivedAt: '2026-0' + (k + 1) + '-01T00:00:00.000Z',
      });
    }
  }
  const bigSales: RoiSaleRow[] = [];
  const bigWaste: RoiWasteRow[] = [];
  for (let i = 0; i < 60000; i++) {
    bigSales.push({
      at: new Date(r.prior.startUtc.getTime() + (i * span) / 60000).toISOString(),
      qtyChange: -1,
      realizedLineRevenue: 3,
      transactionType: 'POS_Sale',
      fromLocation: 'Retail_Floor',
      productId: 'P' + (i % nP),
    });
  }
  for (let i = 0; i < 3000; i++) {
    bigWaste.push({
      at: new Date(r.prior.startUtc.getTime() + (i * span) / 3000).toISOString(),
      qty: 1,
      fromLocation: 'Retail_Floor',
      referenceId: null,
      notes: null,
      department: 'PRODUCE',
      productId: 'P' + (i % nP),
      unitCostAtTime: 1,
    });
  }
  const t = performance.now();
  buildRoiView({
    ...base,
    preset: '90d',
    current: r.current,
    prior: r.prior,
    waste: bigWaste,
    sales: bigSales,
    lots,
  });
  const elapsed = performance.now() - t;
  console.log('R5 ms', Math.round(elapsed), 'for 60k sales / 3k waste / 4k lots');
  assert.ok(elapsed < 1000, `rollup took ${Math.round(elapsed)}ms`);
});

test('R6: current period includes the partial today; prior is full days', () => {
  console.log(
    'R6',
    w.current.endUtc.toISOString(),
    '>',
    now.toISOString(),
    w.prior.from,
    w.prior.to,
    w.current.from,
    w.current.to
  );
  const today = torontoYmd(now);
  assert.ok(w.current.endUtc.getTime() <= now.getTime());
  assert.ok(w.current.to < today);
  assert.ok(w.prior.to < w.current.from);
  assert.equal(
    calendarDaysInclusive(w.prior.from, w.prior.to),
    calendarDaysInclusive(w.current.from, w.current.to)
  );
  const month = roiPeriodRange('mtd', now);
  assert.ok(month.current.to < today);
  assert.equal(
    calendarDaysInclusive(month.prior.from, month.prior.to),
    calendarDaysInclusive(month.current.from, month.current.to)
  );
});
