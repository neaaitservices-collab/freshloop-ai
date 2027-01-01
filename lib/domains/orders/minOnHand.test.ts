import assert from 'node:assert/strict';
import test from 'node:test';
import { stockFromPar } from '@/lib/domains/inventory/parLevel';
import { computeOrderSuggestion } from '@/lib/domains/inventory/orderSuggestion';
import { applyBuyForecastToLevel } from '@/lib/domains/inventory/forecasting';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import {
  computeMinOnHandOrder,
  minOnHandOrderHint,
  parseMinOnHandUnitsInput,
} from '@/lib/domains/orders/minOnHand';

test('below min orders 1 whole case', () => {
  const rated = computeMinOnHandOrder({
    onHand: 5,
    minOnHandUnits: 8,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  assert.equal(rated.low, true);
  assert.equal(rated.orderCases, 1);
  assert.equal(rated.parUnits, 8);
});

test('below min can order more than 1 whole case', () => {
  const rated = computeMinOnHandOrder({
    onHand: 5,
    minOnHandUnits: 40,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  assert.equal(rated.low, true);
  assert.equal(rated.orderCases, 2);
});

test('at min is not low and orders nothing', () => {
  const rated = computeMinOnHandOrder({
    onHand: 8,
    minOnHandUnits: 8,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  assert.equal(rated.low, false);
  assert.equal(rated.orderCases, 0);
});

test('above min is not low and orders nothing', () => {
  const rated = computeMinOnHandOrder({
    onHand: 12,
    minOnHandUnits: 8,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  assert.equal(rated.low, false);
  assert.equal(rated.orderCases, 0);
});

test('zero min with zero on hand is not low', () => {
  const rated = computeMinOnHandOrder({
    onHand: 0,
    minOnHandUnits: 0,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  assert.equal(rated.low, false);
  assert.equal(rated.orderCases, 0);
});

test('unknown pack falls back to whole-case par logic', () => {
  const fallback = computeMinOnHandOrder({
    onHand: 5,
    minOnHandUnits: 8,
    casePackSize: 0,
    unitCost: 1,
    parCases: 2,
  });
  const par = stockFromPar({ onHand: 5, casePackSize: 0, unitCost: 1, parCases: 2 });
  assert.deepEqual(fallback, par);
});

test('null min falls back to parCases', () => {
  const fallback = computeMinOnHandOrder({
    onHand: 5,
    minOnHandUnits: null,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  const par = stockFromPar({ onHand: 5, casePackSize: 32, unitCost: 1, parCases: 2 });
  assert.deepEqual(fallback, par);
});

test('undefined min falls back to parCases', () => {
  const fallback = computeMinOnHandOrder({
    onHand: 5,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
  });
  const par = stockFromPar({ onHand: 5, casePackSize: 32, unitCost: 1, parCases: 2 });
  assert.deepEqual(fallback, par);
});

test('blank min input clears to null; invalid values error', () => {
  assert.deepEqual(parseMinOnHandUnitsInput(''), { ok: true, value: null });
  assert.deepEqual(parseMinOnHandUnitsInput('   '), { ok: true, value: null });
  assert.deepEqual(parseMinOnHandUnitsInput('8'), { ok: true, value: 8 });
  assert.equal(parseMinOnHandUnitsInput('-1').ok, false);
  assert.equal(parseMinOnHandUnitsInput('NaN').ok, false);
  assert.equal(parseMinOnHandUnitsInput('Infinity').ok, false);
});

test('hint describes the whole-case replenishment', () => {
  assert.equal(
    minOnHandOrderHint({
      minOnHandUnits: 8,
      casePackSize: 32,
      containerSingular: 'case',
      containerPlural: 'cases',
      unitLabel: 'each',
    }),
    'Orders 1 case (32 each) when on hand drops below 8 each'
  );
});

test('stockFromPar uses the unit minimum when it is set', () => {
  const rated = stockFromPar({
    onHand: 5,
    casePackSize: 32,
    unitCost: 1,
    parCases: 2,
    minOnHandUnits: 8,
  });
  assert.equal(rated.low, true);
  assert.equal(rated.orderCases, 1);
  assert.equal(rated.parUnits, 8);
});

function suggestionRow(overrides: Partial<StockLevel> = {}): StockLevel {
  return {
    productId: 'p1',
    name: 'Grapefruit',
    barcode: null,
    supplier: 'Vendor',
    department: 'PRODUCE',
    category: 'PRODUCE',
    productType: 'each',
    origin: null,
    unitType: 'each',
    casePackSize: 32,
    receivePackSize: 32,
    splitFactor: 1,
    unitCost: 1,
    onHand: 5,
    kitchenPrepQty: 0,
    parUnits: 8,
    onHandCases: 0.16,
    parCases: 2,
    orderCases: 0,
    orderCost: 0,
    low: true,
    receiveCaseCost: 32,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: 2,
    regularRetailPrice: null,
    isMarkdown: false,
    daysRemaining: 2,
    shelfLifeLabel: '2d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 2,
    minOnHandUnits: 40,
    ...overrides,
  };
}

test('perishable cap cannot drop a forecast order below the unit minimum', () => {
  const result = computeOrderSuggestion(
    suggestionRow(),
    {
      lookbackDays: 7,
      slowLookbackDays: 14,
      slowThreshold: 1,
      deliveryDays: 2,
      nextOrderDays: 2,
      safetyDays: 1,
      capPerishables: true,
    },
    {
      primaryWindowUnits: 70,
      slowWindowUnits: 70,
      usesProductionConsume: false,
      expiredStorageQty: 0,
      storageQty: 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
    }
  );
  assert.equal(result.orderBreakdown.perishableCapped, true);
  assert.ok(result.suggestedCases >= 2);
  assert.ok(5 + result.suggestedCases * 32 >= 40);
  assert.equal(result.orderBreakdown.shortReason, 'Minimum on hand');
});

test('pack 32, on hand 10, par 1 case, minimum 80 orders 3 cases on suggestion and buy list', () => {
  const row = suggestionRow({
    onHand: 10,
    usableOnHand: 10,
    parCases: 1,
    parUnits: 80,
    minOnHandUnits: 80,
    onHandCases: 10 / 32,
    shelfLifeDays: 7,
    posSoldInWindow: 0,
    posSalesDays: 7,
  });
  const suggestion = computeOrderSuggestion(
    row,
    {
      lookbackDays: 7,
      slowLookbackDays: 14,
      slowThreshold: 1,
      deliveryDays: 2,
      nextOrderDays: 2,
      safetyDays: 1,
      capPerishables: false,
    },
    {
      primaryWindowUnits: 0,
      slowWindowUnits: 0,
      usesProductionConsume: false,
      expiredStorageQty: 0,
      storageQty: 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
    }
  );
  const buyList = applyBuyForecastToLevel(row);
  assert.equal(suggestion.orderCases, 3);
  assert.equal(buyList.orderCases, 3);
});

test('with sales, pack 32 on hand 10 par 2 minimum 8 agrees at 0 cases', () => {
  const row = suggestionRow({
    onHand: 10,
    usableOnHand: 10,
    parCases: 2,
    parUnits: 8,
    minOnHandUnits: 8,
    onHandCases: 10 / 32,
    shelfLifeDays: 14,
    posSoldInWindow: 7,
    posSalesDays: 7,
  });
  const suggestion = computeOrderSuggestion(
    row,
    {
      lookbackDays: 7,
      slowLookbackDays: 14,
      slowThreshold: 1,
      deliveryDays: 2,
      nextOrderDays: 1,
      safetyDays: 1,
      capPerishables: false,
    },
    {
      primaryWindowUnits: 7,
      slowWindowUnits: 14,
      usesProductionConsume: false,
      expiredStorageQty: 0,
      storageQty: 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
    }
  );
  const buyList = applyBuyForecastToLevel(row, {
    velocityLookbackDays: 7,
    leadTimeDays: 2,
    safetyStockDays: 1,
    parCoverageDays: 7,
    hooks: {},
  });
  assert.equal(suggestion.orderCases, 0);
  assert.equal(buyList.orderCases, 0);
});


