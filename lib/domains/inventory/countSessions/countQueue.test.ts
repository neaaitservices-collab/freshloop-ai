import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CountLineStaffView, CountQueueProduct } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import {
  buildQueueState,
  exactBarcodeMatch,
  findByQuery,
  firstOpenQueueIndex,
  nextUncountedAfter,
  prefillFor,
  sortAlpha,
} from '@/lib/domains/inventory/countSessions/countQueue';

const p = (id: string, name: string, barcode: string | null = null, defaultUnit = 'units'): CountQueueProduct => ({
  id,
  name,
  barcode,
  defaultUnit,
});

const line = (productId: string, countedQty: number, unit: string): CountLineStaffView =>
  ({
    id: `line-${productId}`,
    sessionId: 's1',
    productId,
    productName: productId,
    barcode: null,
    location: 'Main_Storage',
    countedQty,
    unit,
    countedAt: new Date().toISOString(),
    countedBy: 'u1',
    unitCostAtCount: 0,
    reasonCode: null,
    reasonNote: null,
    recountRequested: false,
    pendingVendorCredit: false,
  }) as CountLineStaffView;

describe('sortAlpha', () => {
  it('sorts case-insensitively and stably by id', () => {
    const sorted = sortAlpha([p('b', 'banana'), p('a', 'Apple'), p('c', 'apple')]);
    assert.deepEqual(
      sorted.map((row) => row.id),
      ['a', 'c', 'b']
    );
  });
});

describe('buildQueueState', () => {
  it('marks counted, skipped, and uncounted', () => {
    const products = [p('1', 'A'), p('2', 'B'), p('3', 'C')];
    const { items, counts } = buildQueueState(products, [line('2', 1, 'units')], new Set(['3']));
    assert.equal(counts.counted, 1);
    assert.equal(counts.skipped, 1);
    assert.equal(counts.uncounted, 1);
    assert.equal(counts.total, 3);
    assert.equal(items[0]?.status, 'uncounted');
    assert.equal(items[1]?.status, 'counted');
    assert.equal(items[2]?.status, 'skipped');
  });
});

describe('nextUncountedAfter', () => {
  it('wraps to next uncounted then skipped', () => {
    const products = [p('1', 'A'), p('2', 'B'), p('3', 'C')];
    const { items } = buildQueueState(products, [line('1', 0, 'units')], new Set(['2']));
    assert.equal(nextUncountedAfter(items, 0), 2);
    const allCounted = buildQueueState(products, [line('1', 1, 'units'), line('2', 1, 'units'), line('3', 1, 'units')], new Set());
    assert.equal(nextUncountedAfter(allCounted.items, 0), null);
  });
});

describe('firstOpenQueueIndex', () => {
  it('prefers uncounted over skipped', () => {
    const products = [p('1', 'A'), p('2', 'B')];
    const { items } = buildQueueState(products, [line('1', 1, 'units')], new Set(['2']));
    assert.equal(firstOpenQueueIndex(items), 1);
  });
});

describe('findByQuery and barcode', () => {
  const products = [p('1', 'Whole Milk', '041234'), p('2', 'Eggs', '0999')];

  it('matches name contains and barcode', () => {
    assert.deepEqual(findByQuery(products, 'milk').map((row) => row.id), ['1']);
    assert.deepEqual(findByQuery(products, '041').map((row) => row.id), ['1']);
    assert.equal(exactBarcodeMatch(products, '0999')?.id, '2');
  });
});

describe('prefillFor', () => {
  it('prefills qty only when unit matches default', () => {
    const product = p('1', 'A', null, 'lb');
    assert.deepEqual(prefillFor(product, undefined), { unit: 'lb', quantity: '' });
    assert.deepEqual(prefillFor(product, line('1', 4, 'kg')), { unit: 'lb', quantity: '' });
    assert.deepEqual(prefillFor(product, line('1', 4, 'lb')), { unit: 'lb', quantity: '4' });
  });
});