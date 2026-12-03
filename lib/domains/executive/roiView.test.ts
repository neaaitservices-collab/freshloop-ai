import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRoiView } from '@/lib/domains/executive/roiView';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import type { RoiLot, RoiSaleRow, RoiWasteRow } from '@/lib/domains/executive/roiMath';

const CURRENT = torontoRange('2026-11-02', '2026-11-08');
const PRIOR = torontoRange('2026-10-26', '2026-11-01');

function lot(unitCost: number, expirationAt: string, qtyRemaining = 20): RoiLot {
  return {
    productId: 'apple',
    location: 'Retail_Floor',
    unitCost,
    qtyRemaining,
    expirationAt,
    receivedAt: '2026-10-01T00:00:00.000Z',
  };
}

function sale(at: string, revenue: number, productId = 'apple'): RoiSaleRow {
  return {
    at,
    qtyChange: -10,
    realizedLineRevenue: revenue,
    transactionType: 'Sale',
    fromLocation: 'Retail_Floor',
    productId,
  };
}

function discard(at: string, qty: number, unitCostAtTime: number | null = 5): RoiWasteRow {
  return {
    at,
    qty,
    fromLocation: 'Retail_Floor',
    referenceId: null,
    notes: 'Discarded from inventory to waste',
    department: 'GROCERY',
    productId: 'apple',
    unitCostAtTime,
  };
}

function view(extra?: Partial<Parameters<typeof buildRoiView>[0]>) {
  return buildRoiView({
    preset: '30d',
    current: CURRENT,
    prior: PRIOR,
    waste: [
      discard('2026-10-27T15:00:00.000Z', 2),
      discard('2026-11-03T15:00:00.000Z', 1),
    ],
    sales: [sale('2026-10-27T16:00:00.000Z', 200), sale('2026-11-03T16:00:00.000Z', 200)],
    lots: [lot(9, '2026-12-01T00:00:00.000Z'), lot(5, '2026-11-01T00:00:00.000Z')],
    laborEntries: {},
    laborRate: 17.6,
    monthlyCost: 180,
    wasteGoalPct: 2.5,
    ...extra,
  });
}

function card(result: ReturnType<typeof buildRoiView>, id: string) {
  const found = result.cards.find((item) => item.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

test('money saved is the waste-percent change applied to current sales', () => {
  const result = view();
  const saved = card(result, 'saved');
  assert.equal(saved.value, '$5.00');
  assert.match(saved.detail, /applied to this period/);
  assert.match(saved.tooltip, /Refunds are not netted/);
  const waste = card(result, 'waste');
  assert.equal(waste.value, '2.5%');
  assert.match(waste.detail, /Goal 2\.5%/);
  assert.match(waste.detail, /At the goal/);
  const margin = card(result, 'margin');
  assert.equal(margin.value, '75.0%');
  assert.match(margin.tooltip, /Refunds are not netted/);
  const payback = card(result, 'payback');
  assert.match(payback.tooltip, /\$180\.00 default ÷ monthly savings/);
  assert.equal(payback.tooltip.includes('placeholder'), false);
  assert.notEqual(payback.value, '—');
});

test('labor hours add to money saved for the current period', () => {
  const plain = view();
  const withHours = view({ laborEntries: { '2026-11-02': 2 }, laborRate: 10 });
  assert.equal(card(plain, 'saved').value, '$5.00');
  assert.equal(card(withHours, 'saved').value, '$25.00');
  assert.match(card(withHours, 'saved').detail, /labor hours saved/i);
});

test('a higher current sales base prices the waste-percent change, not the raw dollar drop', () => {
  const result = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 2), discard('2026-11-03T15:00:00.000Z', 2)],
    sales: [sale('2026-10-27T16:00:00.000Z', 200), sale('2026-11-03T16:00:00.000Z', 400)],
  });
  assert.equal(card(result, 'saved').value, '$10.00');
});

test('payback is a dash when savings are not positive, including an injected cost of 240', () => {
  const flat = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), discard('2026-11-03T15:00:00.000Z', 1)],
    monthlyCost: 240,
  });
  assert.equal(card(flat, 'saved').value, '$0.00');
  assert.equal(card(flat, 'payback').value, '—');
  assert.match(card(flat, 'payback').tooltip, /\$240\.00 ÷ monthly savings/);

  const worse = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), discard('2026-11-03T15:00:00.000Z', 3)],
  });
  assert.equal(card(worse, 'saved').value, '-$10.00');
  assert.equal(card(worse, 'payback').value, '—');
});

test('empty periods and thin sales stay blank instead of $0 or 0%', () => {
  const noPrior = view({
    waste: [discard('2026-11-03T15:00:00.000Z', 1)],
    sales: [sale('2026-11-03T16:00:00.000Z', 200)],
  });
  assert.equal(card(noPrior, 'saved').value, '—');
  assert.match(card(noPrior, 'saved').detail, /No prior period/);
  assert.equal(card(noPrior, 'payback').value, '—');
  assert.equal(card(noPrior, 'saved').value.includes('$0'), false);

  const thin = view({
    sales: [sale('2026-10-27T16:00:00.000Z', 40), sale('2026-11-03T16:00:00.000Z', 40)],
  });
  assert.equal(card(thin, 'waste').value, '—');
  assert.match(card(thin, 'waste').detail, /under \$100/);
  assert.equal(card(thin, 'margin').value, '—');
  assert.match(card(thin, 'margin').detail, /under \$100/);
});

test('a missing stored cost is left out, and a depleted lot still prices the sale', () => {
  const unpriced = view({
    waste: [
      discard('2026-10-27T15:00:00.000Z', 2, null),
      discard('2026-11-03T15:00:00.000Z', 1, null),
    ],
    lots: [],
  });
  assert.equal(card(unpriced, 'saved').value, '$0.00');
  assert.match(card(unpriced, 'saved').detail, /2 waste lines left out/);
  assert.equal(unpriced.trend.ok, true);
  assert.equal(unpriced.departments.ok, true);
  assert.match(card(unpriced, 'margin').detail, /1 sale line left out/);

  const soldThrough = view({
    lots: [lot(5, '2026-11-01T00:00:00.000Z', 0)],
  });
  assert.equal(card(soldThrough, 'margin').value, '75.0%');
});

test('prior discards keep the cost stored on the row when today’s lot is cheaper', () => {
  const result = view({
    waste: [
      discard('2026-10-27T15:00:00.000Z', 10, 5),
      discard('2026-11-03T15:00:00.000Z', 10, 2),
    ],
    lots: [lot(2, '2026-12-01T00:00:00.000Z')],
  });
  assert.equal(card(result, 'saved').value, '$30.00');
});

test('waste uses the stored row cost and stored scrap dollars, and scrap stays in kitchen', () => {
  const scrap: RoiWasteRow = {
    at: '2026-11-04T15:00:00.000Z',
    qty: 0,
    fromLocation: 'Kitchen_Prep',
    referenceId: 'VOL-SCRAP-BUCKET-1',
    notes: JSON.stringify({ kind: 'SCRAP_VOLUMETRIC_BUCKET', estimatedDollars: 39 }),
    department: 'GROCERY',
    productId: 'anchor',
  };
  const prep: RoiWasteRow = {
    at: '2026-11-04T18:00:00.000Z',
    qty: 1,
    fromLocation: 'Kitchen_Prep',
    referenceId: null,
    notes: 'Discarded from kitchen prep to waste',
    department: 'GROCERY',
    productId: 'apple',
    unitCostAtTime: 3,
  };
  const produce: RoiWasteRow = {
    ...discard('2026-11-05T15:00:00.000Z', 1),
    department: 'PRODUCE',
  };
  const legacy: RoiWasteRow = {
    at: '2026-10-28T15:00:00.000Z',
    qty: 0,
    fromLocation: 'Kitchen_Prep',
    referenceId: null,
    notes: 'Volumetric scrap 1 cubeta',
    department: 'PRODUCE',
    productId: 'apple',
  };
  const result = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), legacy, scrap, prep, produce],
    lots: [lot(5, '2026-11-01T00:00:00.000Z')],
  });
  assert.equal(result.departments.ok, true);
  if (result.departments.ok) {
    const byId = Object.fromEntries(result.departments.rows.map((row) => [row.id, row.value]));
    assert.equal(byId.kitchen, '$42.00');
    assert.equal(byId.produce, '$5.00');
    assert.equal(byId.grocery, '$0.00');
  }
  assert.equal(result.trend.ok, true);
  assert.notEqual(card(result, 'saved').value, '—');
});
