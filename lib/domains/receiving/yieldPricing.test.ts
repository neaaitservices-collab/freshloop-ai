import test from 'node:test';
import assert from 'node:assert/strict';
import {
  caseFloorForTargetMargin,
  floorPriceForTargetMargin,
  resolvePricingEconomics,
  caseCostForPricing,
  totalCaseCostFromYield,
  unitCostFromCaseCost,
  unitFloorPriceForMarginPreset,
} from '@/lib/domains/receiving/yieldPricing';

test('resolvePricingEconomics: per-unit standardCost (receive path)', () => {
  const econ = resolvePricingEconomics({
    standardCost: 2.175,
    packSize: 40,
    splitFactor: 1,
  });
  assert.ok(econ !== null);
  assert.equal(econ.caseCost, 87);
  assert.ok(Math.abs(econ.unitCostPerSellable - 2.175) < 0.001);
});

test('resolvePricingEconomics: legacy case cost stored in standardCost', () => {
  const econ = resolvePricingEconomics({
    standardCost: 87,
    packSize: 40,
    splitFactor: 1,
  });
  assert.ok(econ !== null);
  assert.equal(econ.caseCost, 87);
  assert.ok(Math.abs(econ.unitCostPerSellable - 2.175) < 0.001);
});

test('unitFloorPriceForMarginPreset: explicit /0.65 and /0.60 divisors', () => {
  assert.equal(unitFloorPriceForMarginPreset(2.1, '40'), 3.5);
  assert.ok(Math.abs((unitFloorPriceForMarginPreset(2.1, '35') ?? 0) - 3.23) < 0.01);
});

test('floor price: case cost ÷ pack, then 40% margin (green beans)', () => {
  const econ = resolvePricingEconomics({
    standardCost: 87,
    packSize: 40,
    splitFactor: 1,
  });
  assert.ok(econ !== null);
  const perLb = floorPriceForTargetMargin({
    caseCost: econ.caseCost,
    packSize: 40,
    splitFactor: 1,
    marginMode: '40',
    customMarginPercent: 0,
  });
  assert.ok(perLb !== null);
  assert.ok(Math.abs(perLb - 3.625) < 0.02);
  const caseFloor = caseFloorForTargetMargin({ caseCost: econ.caseCost, marginMode: '40' });
  assert.ok(caseFloor !== null);
  assert.ok(Math.abs(caseFloor - 145) < 0.5);
});

test('cost helpers return null for zero or missing factors', () => {
  assert.equal(unitCostFromCaseCost(10, 0, 1), null);
  assert.equal(unitCostFromCaseCost(10, 12, 0), null);
  assert.equal(unitCostFromCaseCost(-1, 12, 1), null);
  assert.equal(resolvePricingEconomics({ standardCost: 0, packSize: 40, splitFactor: 1 }), null);
  assert.equal(resolvePricingEconomics({ standardCost: 2, packSize: 0, splitFactor: 1 }), null);
  assert.equal(totalCaseCostFromYield({ unitCostPerSellable: 0, packSize: 12, splitFactor: 1 }), null);
  assert.equal(totalCaseCostFromYield({ unitCostPerSellable: 2, packSize: 0, splitFactor: 1 }), null);
  assert.equal(totalCaseCostFromYield({ unitCostPerSellable: 2, packSize: 12, splitFactor: 0 }), null);
  assert.equal(caseCostForPricing({ standardCost: 0, packSize: 40, splitFactor: 1 }), null);
});
