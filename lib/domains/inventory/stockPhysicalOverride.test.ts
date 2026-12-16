import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStockLevel } from '@/lib/domains/inventory/stock';
import {
  planShelfAdjustment,
  shopperShelfCases,
  shopperShelfUnits,
} from '@/lib/domains/inventory/shelfStockMath';

test('shopperShelfUnits includes retail floor and deli production bucket', () => {
  assert.equal(shopperShelfUnits({ onHand: 10, productionQty: 4 }), 14);
  assert.equal(
    shopperShelfCases({ onHand: 10, productionQty: 4, casePackSize: 12 }),
    Number((14 / 12).toFixed(4))
  );
});

test('planShelfAdjustment lifts a negative floor when target shelf exceeds current total', () => {
  assert.deepEqual(
    planShelfAdjustment({ targetUnits: 0, floorOnHand: -22.8, deliOnHand: 0 }),
    { floorDelta: 22.8, deliDelta: 0 }
  );
});

test('planShelfAdjustment shrinks deli when floor is negative and total must drop', () => {
  assert.deepEqual(
    planShelfAdjustment({ targetUnits: 0, floorOnHand: -5, deliOnHand: 10 }),
    { floorDelta: 0, deliDelta: -5 }
  );
});

test('buildStockLevel derives cases from unit on-hand when case aggregate drifts', () => {
  const level = buildStockLevel({
    productId: 'p',
    name: 'Bananas',
    supplier: 'Farm',
    unitType: 'EACH',
    casePackSize: 12,
    unitCost: 1,
    onHand: 48,
    onHandCases: -4.25,
  });
  assert.equal(level.onHand, 48);
  assert.equal(level.onHandCases, 4);
});