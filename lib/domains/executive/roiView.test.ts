import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRoiView } from '@/lib/domains/executive/roiView';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import type { RoiLot, RoiSaleRow, RoiWasteRow } from '@/lib/domains/executive/roiMath';

const CURRENT = torontoRange('2026-11-02', '2026-11-08');
const PRIOR = torontoRange('2026-10-26', '2026-11-01');

function lot(unitCost: number, expirationAt: string): RoiLot {
  return {
    productId: 'apple',
    location: 'Retail_Floor',
    unitCost,
    qtyRemaining: 20,
    expirationAt,
    receivedAt: '2026-10-01T00:00:00.000Z',
  };
}

function sale(at: string, revenue: number): RoiSaleRow {
  return {
    at,
    qtyChange: -10,
    realizedLineRevenue: revenue,
    transactionType: 'Sale',
    fromLocation: 'Retail_Floor',
    productId: 'apple',
  };
}

function discard(at: string, qty: number): RoiWasteRow {
  return {
    at,
    qty,
    fromLocation: 'Retail_Floor',
    referenceId: null,
    notes: 'Discarded from inventory to waste',
    department: 'GROCERY',
    productId: 'apple',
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

test('money saved is the waste drop, and labor is labeled when there are no entries', () => {
  const result = view();
  const saved = card(result, 'saved');
  assert.equal(saved.value, '$5.00');
  assert.match(saved.detail, /No labor entries yet/);
  assert.equal(saved.value.includes('$0'), false);
  const waste = card(result, 'waste');
  assert.equal(waste.value, '2.5%');
  assert.match(waste.detail, /Goal 2\.5%/);
  assert.match(waste.detail, /At the goal/);
  const margin = card(result, 'margin');
  assert.equal(margin.value, '75.0%');
  const payback = card(result, 'payback');
  assert.match(payback.tooltip, /\$180 default FreshLoop cost ÷ monthly savings/);
  assert.notEqual(payback.value, '—');
});

test('completed weekly entries are added to money saved at the store labor rate', () => {
  const result = view({ laborEntries: { '2026-11-02': 2 } });
  const saved = card(result, 'saved');
  assert.equal(saved.value, '$40.20');
  assert.match(saved.detail, /\$35\.20 labor/);
  assert.match(saved.detail, /17\.60/);
});

test('a missing labor week is not treated as zero hours', () => {
  const result = view({
    current: torontoRange('2026-11-02', '2026-11-15'),
    prior: torontoRange('2026-10-19', '2026-11-01'),
    laborEntries: { '2026-11-02': 2 },
  });
  const saved = card(result, 'saved');
  assert.equal(saved.value, '$5.00');
  assert.match(saved.detail, /Waste dollars only/);
  assert.match(saved.detail, /No hours entered/);
  assert.doesNotMatch(saved.detail, /\$0\.00 labor/);
});

test('payback is a dash when savings are not positive, including an injected cost of 240', () => {
  const flat = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), discard('2026-11-03T15:00:00.000Z', 1)],
    monthlyCost: 240,
  });
  assert.equal(card(flat, 'saved').value, '$0.00');
  assert.equal(card(flat, 'payback').value, '—');
  assert.match(card(flat, 'payback').tooltip, /\$240 FreshLoop cost ÷ monthly savings/);

  const worse = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), discard('2026-11-03T15:00:00.000Z', 3)],
  });
  assert.equal(card(worse, 'saved').value, '−$10.00');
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

test('waste uses FIFO lot cost and stored scrap dollars, and scrap stays in kitchen', () => {
  const unpriced = view({ lots: [] });
  assert.equal(card(unpriced, 'saved').value, '—');
  assert.match(card(unpriced, 'saved').detail, /FIFO lot cost/);
  assert.equal(unpriced.trend.ok, false);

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
  };
  const produce: RoiWasteRow = {
    ...discard('2026-11-05T15:00:00.000Z', 1),
    department: 'PRODUCE',
  };
  const result = view({
    waste: [discard('2026-10-27T15:00:00.000Z', 1), scrap, prep, produce],
    lots: [
      lot(5, '2026-11-01T00:00:00.000Z'),
      { ...lot(4, '2026-11-01T00:00:00.000Z'), location: 'Kitchen_Prep', unitCost: 3 },
    ],
  });
  assert.equal(result.departments.ok, true);
  if (result.departments.ok) {
    const byId = Object.fromEntries(result.departments.rows.map((row) => [row.id, row.value]));
    assert.equal(byId.kitchen, '$42.00');
    assert.equal(byId.produce, '$5.00');
    assert.equal(byId.grocery, '$0.00');
  }
  assert.equal(card(result, 'saved').value, '−$42.00');
});
