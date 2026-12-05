import assert from 'node:assert/strict';
import test from 'node:test';
import { receiveUnitFromInvoiceUnit } from '@/lib/domains/receiving/invoiceUnitKind';
import { convertReceivedToStock, receivedCostMoveWarning } from '@/lib/domains/receiving/receivedUnit';

test('BAG 1 of a 10 lb item is 1.00 cs / 10 lb', () => {
  assert.equal(receiveUnitFromInvoiceUnit('BAG', 1), 'bag');
  const converted = convertReceivedToStock({
    receivedQty: 1,
    receivedUnit: 'bag',
    unitCost: 14,
    packSize: 10,
    yieldMultiplier: 1,
    splitFactor: 1,
    stockUnit: 'lb',
  });
  assert.equal(converted.ok, true);
  if (!converted.ok) return;
  assert.equal(converted.plan.summary, '1.00 cs / 10 lb');
  assert.equal(converted.plan.stockQty, 10);
  assert.equal(converted.plan.stockUnit, 'lb');
  assert.equal(converted.plan.unitCost, 1.4);
});

test('a split divisor changes the stock qty of a container', () => {
  const converted = convertReceivedToStock({
    receivedQty: 1,
    receivedUnit: 'case',
    unitCost: 10,
    packSize: 10,
    yieldMultiplier: 1,
    splitFactor: 2,
    stockUnit: 'lb',
  });
  assert.equal(converted.ok, true);
  if (!converted.ok) return;
  assert.equal(converted.plan.stockQty, 5);
  assert.equal(converted.plan.unitCost, 2);
});

test('PC 4.775 on a pack-2 item stays 4.775 units', () => {
  assert.equal(receiveUnitFromInvoiceUnit('PC', 4.775), 'each');
  const converted = convertReceivedToStock({
    receivedQty: 4.775,
    receivedUnit: 'each',
    unitCost: 2,
    packSize: 2,
    yieldMultiplier: 1,
    splitFactor: 1,
    stockUnit: 'units',
  });
  assert.equal(converted.ok, true);
  if (!converted.ok) return;
  assert.equal(converted.plan.stockQty, 4.775);
  assert.equal(converted.plan.stockUnit, 'units');
  assert.equal(converted.plan.summary, '4.775 units');
  assert.equal(converted.plan.unitCost, 2);
});

test('3 kg on a lb item is 6.61 lb', () => {
  assert.equal(receiveUnitFromInvoiceUnit('kg', 3), 'kg');
  const converted = convertReceivedToStock({
    receivedQty: 3,
    receivedUnit: 'kg',
    unitCost: 2,
    packSize: 10,
    yieldMultiplier: 1,
    splitFactor: 1,
    stockUnit: 'lb',
  });
  assert.equal(converted.ok, true);
  if (!converted.ok) return;
  assert.equal(converted.plan.stockQty, 6.61);
  assert.equal(converted.plan.stockUnit, 'lb');
  assert.equal(converted.plan.summary, '6.61 lb');
});

test('2 L on a lb item is blocked', () => {
  assert.equal(receiveUnitFromInvoiceUnit('L', 2), 'L');
  const converted = convertReceivedToStock({
    receivedQty: 2,
    receivedUnit: 'L',
    unitCost: 4,
    packSize: 10,
    yieldMultiplier: 1,
    splitFactor: 1,
    stockUnit: 'lb',
    packUnit: 'lb',
  });
  assert.equal(converted.ok, false);
  if (converted.ok) return;
  assert.match(converted.error, /Cannot convert L to lb/);
  assert.match(converted.error, /volume and weight/);
});

test('price movement uses the store threshold and falls back to 50% when it is absent', () => {
  assert.match(receivedCostMoveWarning(4, 4.4, 8) ?? '', /more than 8%/);
  assert.equal(receivedCostMoveWarning(4, 4.2, 8), null);
  assert.equal(receivedCostMoveWarning(4, 5.5, null), null);
  assert.match(receivedCostMoveWarning(4, 6.1, null) ?? '', /more than 50%/);
});
