import assert from 'node:assert/strict';
import test from 'node:test';
import {
  caseCostChangeAccessibleLabel,
  computeCaseCostChange,
  pickPreviousCaseCost,
  receiptCaseCost,
} from '@/lib/domains/inventory/caseCostChange';

test('case cost up: 42.00 vs previous 39.00', () => {
  const change = computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: 39 });
  assert.equal(change.kind, 'up');
  if (change.kind !== 'up') return;
  assert.equal(change.current, 42);
  assert.equal(change.previous, 39);
  assert.equal(change.delta, 3);
});

test('case cost down: 33.00 vs previous 35.00', () => {
  const change = computeCaseCostChange({ currentCaseCost: 33, previousCaseCost: 35 });
  assert.equal(change.kind, 'down');
  if (change.kind !== 'down') return;
  assert.equal(change.current, 33);
  assert.equal(change.previous, 35);
  assert.equal(change.delta, -2);
});

test('equal case costs are not a change', () => {
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: 42 }), {
    kind: 'none',
  });
});

test('missing previous case cost is not a change', () => {
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: null }), {
    kind: 'none',
  });
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: undefined }), {
    kind: 'none',
  });
});

test('null, zero, or negative current cost is not a change', () => {
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: null, previousCaseCost: 39 }), {
    kind: 'none',
  });
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 0, previousCaseCost: 39 }), {
    kind: 'none',
  });
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: -1, previousCaseCost: 39 }), {
    kind: 'none',
  });
});

test('zero or negative previous cost is not a change', () => {
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: 0 }), {
    kind: 'none',
  });
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: -2 }), {
    kind: 'none',
  });
});

test('costs that match after rounding to cents are not a change', () => {
  assert.deepEqual(computeCaseCostChange({ currentCaseCost: 42.001, previousCaseCost: 42.004 }), {
    kind: 'none',
  });
});

test('costs that differ after rounding to cents report the rounded values', () => {
  const change = computeCaseCostChange({ currentCaseCost: 42.006, previousCaseCost: 41.999 });
  assert.equal(change.kind, 'up');
  if (change.kind !== 'up') return;
  assert.equal(change.current, 42.01);
  assert.equal(change.previous, 42);
  assert.equal(change.delta, 0.01);
});

test('receiptCaseCost converts unit cost and quantities to a case cost', () => {
  assert.equal(receiptCaseCost({ unitCostAtTime: 1.3125, qtyChange: 32, qtyCases: 1 }), 42);
  assert.equal(receiptCaseCost({ unitCostAtTime: 1.3125, qtyChange: 32, qtyCases: null }), null);
  assert.equal(receiptCaseCost({ unitCostAtTime: 1.3125, qtyChange: 32, qtyCases: 0 }), null);
  assert.equal(receiptCaseCost({ unitCostAtTime: 0, qtyChange: 32, qtyCases: 1 }), null);
});

test('pickPreviousCaseCost walks newest receipts and skips the current cost', () => {
  assert.equal(pickPreviousCaseCost(42, [42, 42, 39]), 39);
  assert.equal(pickPreviousCaseCost(42, [42, 39]), 39);
  assert.equal(pickPreviousCaseCost(42, [39]), 39);
  assert.equal(pickPreviousCaseCost(42, [42]), null);
  assert.equal(pickPreviousCaseCost(42, []), null);
});

test('weighed lb receipt on a preserved case pack is not a case-cost change', () => {
  const weighed = receiptCaseCost({
    unitCostAtTime: 1.98,
    qtyChange: 10,
    qtyCases: 1,
    snapshotPackUnit: 'LBS',
    packMeasureUnit: 'case',
    unitType: 'UNIT',
    receivePackSize: 10,
  });
  assert.equal(weighed, null);
  assert.equal(pickPreviousCaseCost(16, [weighed]), null);
  assert.deepEqual(
    computeCaseCostChange({
      currentCaseCost: 16,
      previousCaseCost: pickPreviousCaseCost(16, [weighed]),
    }),
    { kind: 'none' }
  );
});

test('accessible label names the previous cost and direction', () => {
  const up = computeCaseCostChange({ currentCaseCost: 42, previousCaseCost: 39 });
  const down = computeCaseCostChange({ currentCaseCost: 33, previousCaseCost: 35 });
  assert.equal(caseCostChangeAccessibleLabel(up), 'Previous case cost $39.00, up $3.00');
  assert.equal(caseCostChangeAccessibleLabel(down), 'Previous case cost $35.00, down $2.00');
  assert.equal(caseCostChangeAccessibleLabel({ kind: 'none' }), '');
});
