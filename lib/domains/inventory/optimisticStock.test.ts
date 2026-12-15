import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOptimisticMove, applyOptimisticStockCases } from '@/lib/domains/inventory/optimisticStock';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function level(partial: Partial<StockLevel> & Pick<StockLevel, 'productId'>): StockLevel {
  const { productId, ...rest } = partial;
  return {
    productId,
    name: 'Bananas',
    barcode: null,
    supplier: 'Farm',
    department: 'PRODUCE',
    category: 'PRODUCE',
    productType: 'RETAIL',
    origin: null,
    unitType: 'EACH',
    casePackSize: 12,
    receivePackSize: 12,
    splitFactor: 1,
    unitCost: 1,
    onHand: partial.onHand ?? 10,
    kitchenPrepQty: partial.kitchenPrepQty ?? 0,
    parUnits: 0,
    onHandCases: partial.onHandCases ?? 10 / 12,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: 3,
    regularRetailPrice: 3,
    isMarkdown: false,
    daysRemaining: 2,
    shelfLifeLabel: '2d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 7,
    ...rest,
  };
}

test('applyOptimisticMove rescue moves qty floor to kitchen', () => {
  const row = level({ productId: 'x', onHand: 10, kitchenPrepQty: 0 });
  const next = applyOptimisticMove(row, 'rescue', 4);
  assert.equal(next.onHand, 6);
  assert.equal(next.kitchenPrepQty, 4);
});

test('applyOptimisticMove sale caps at on-hand', () => {
  const row = level({ productId: 'x', onHand: 3 });
  const next = applyOptimisticMove(row, 'sale', 99);
  assert.equal(next.onHand, 0);
});

test('applyOptimisticMove waste never goes negative on floor', () => {
  const row = level({ productId: 'x', onHand: 2 });
  const next = applyOptimisticMove(row, 'waste', 5);
  assert.equal(next.onHand, 0);
});

test('applyOptimisticStockCases sets shelf units from cases × pack', () => {
  const row = level({ productId: 'x', onHand: 5, onHandCases: 5 / 12 });
  const next = applyOptimisticStockCases(row, 3);
  assert.equal(next.onHand, 36);
  assert.equal(next.onHandCases, 3);
  assert.equal(next.productionQty, 0);
});

test('applyOptimisticStockCases shrinks deli when floor cannot absorb reduction alone', () => {
  const row = level({
    productId: 'x',
    onHand: 10,
    productionQty: 4,
    onHandCases: 10 / 12,
    casePackSize: 12,
  });
  const next = applyOptimisticStockCases(row, 1);
  assert.equal(next.onHand + (next.productionQty ?? 0), 12);
});

test('applyOptimisticMove supports production_to_floor, production_sale, and production_waste', () => {
  const row = level({
    productId: 'loaf',
    onHand: 2,
    productionQty: 8,
    casePackSize: 4,
    isManufactured: true,
  });
  const toFloor = applyOptimisticMove(row, 'production_to_floor', 5);
  assert.equal(toFloor.productionQty, 3);
  assert.equal(toFloor.onHand, 7);

  const sold = applyOptimisticMove(row, 'production_sale', 3);
  assert.equal(sold.productionQty, 5);
  assert.equal(sold.onHand, 2);

  const wasted = applyOptimisticMove(row, 'production_waste', 20);
  assert.equal(wasted.productionQty, 0);
});
