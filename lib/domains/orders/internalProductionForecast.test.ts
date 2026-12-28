import assert from 'node:assert/strict';
import test from 'node:test';
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';
import type { StockLevel } from '@/lib/domains/inventory/stock';

test('computeInternalProductionForecast returns empty without manufactured rows', async () => {
  const row: StockLevel = {
    productId: 'p1',
    name: 'Lettuce',
    barcode: null,
    supplier: 'S',
    department: 'PRODUCE',
    category: 'Produce',
    productType: 'grocery',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 1,
    onHand: 5,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: null,
    regularRetailPrice: null,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    isManufactured: false,
  };
  const result = await computeInternalProductionForecast(
    [row],
    {
      lookbackDays: 7,
      slowLookbackDays: 28,
      slowThreshold: 0.5,
      deliveryDays: 2,
      nextOrderDays: 1,
      safetyDays: 1,
      capPerishables: false,
    },
    undefined
  );
  assert.equal(result.products.length, 0);
});