import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  countWeightPairAllowed,
  crossTypeSellableMultiplier,
  inverseFactor,
  isCountWeightPair,
  parseWeightFromItemName,
  suggestedFactorFromName,
} from '@/lib/domains/inventory/countWeightConversion';

const catalog: CatalogUnitRecord[] = [
  { id: 'unit-seed-each', name: 'Each', abbreviation: 'each', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'unit-seed-bag', name: 'Bag', abbreviation: 'bag', dimension: 'container', factorToBase: 1, archived: false },
  { id: 'unit-seed-lb', name: 'Pound', abbreviation: 'lb', dimension: 'weight', factorToBase: 453.592, archived: false },
  { id: 'unit-seed-kg', name: 'Kilogram', abbreviation: 'kg', dimension: 'weight', factorToBase: 1000, archived: false },
  { id: 'unit-seed-l', name: 'Liter', abbreviation: 'L', dimension: 'volume', factorToBase: 1000, archived: false },
];

test('count/weight pairs are detected and same-type or volume pairs are not', () => {
  assert.equal(isCountWeightPair('bag', 'lb', catalog), true);
  assert.equal(isCountWeightPair('each', 'lb', catalog), true);
  assert.equal(isCountWeightPair('lb', 'each', catalog), true);
  assert.equal(isCountWeightPair('kg', 'bag', catalog), true);
  assert.equal(isCountWeightPair('lb', 'kg', catalog), false);
  assert.equal(isCountWeightPair('each', 'bag', catalog), false);
  assert.equal(isCountWeightPair('lb', 'L', catalog), false);
});

test('count/weight factors must be finite, positive, and at most 1,000,000', () => {
  assert.equal(crossTypeSellableMultiplier(25), 25);
  assert.equal(crossTypeSellableMultiplier(0.5), 0.5);
  assert.equal(crossTypeSellableMultiplier(1_000_000), 1_000_000);
  assert.equal(crossTypeSellableMultiplier(0), null);
  assert.equal(crossTypeSellableMultiplier(-2), null);
  assert.equal(crossTypeSellableMultiplier(Number.NaN), null);
  assert.equal(crossTypeSellableMultiplier(Number.POSITIVE_INFINITY), null);
  assert.equal(crossTypeSellableMultiplier(1_000_000.1), null);
  assert.equal(crossTypeSellableMultiplier(null), null);
  assert.equal(countWeightPairAllowed('bag', 'lb', 25, catalog), true);
  assert.equal(countWeightPairAllowed('bag', 'lb', null, catalog), false);
  assert.equal(countWeightPairAllowed('lb', 'L', 25, catalog), false);
});

test('inverse factor is one divided by the stored factor', () => {
  assert.equal(inverseFactor(2), 0.5);
  assert.equal(inverseFactor(25), 0.04);
  assert.equal(inverseFactor(0), null);
});

test('parseWeightFromItemName reads printed lb and kg amounts', () => {
  assert.deepEqual(parseWeightFromItemName('BEETS RED 25LB'), { amount: 25, unit: 'lb' });
  assert.deepEqual(parseWeightFromItemName('10 LB'), { amount: 10, unit: 'lb' });
  assert.deepEqual(parseWeightFromItemName('5KG'), { amount: 5, unit: 'kg' });
  assert.equal(parseWeightFromItemName('GOLDEN BEETS'), null);
  assert.deepEqual(parseWeightFromItemName('25 LB'), { amount: 25, unit: 'lb' });
  assert.deepEqual(parseWeightFromItemName('25LBS'), { amount: 25, unit: 'lb' });
  assert.deepEqual(parseWeightFromItemName('10 lb.'), { amount: 10, unit: 'lb' });
  assert.deepEqual(parseWeightFromItemName('5 kg'), { amount: 5, unit: 'kg' });
});

test('suggestedFactorFromName proposes split units per pack unit from the item name', () => {
  assert.equal(suggestedFactorFromName('BEETS RED 25LB', 25, 'each', 'lb', catalog), 1);
  assert.equal(suggestedFactorFromName('BEETS RED 25LB', 1, 'bag', 'lb', catalog), 25);
  assert.equal(suggestedFactorFromName('BEETS RED 25LB', 40, 'lb', 'each', catalog), null);
  assert.equal(suggestedFactorFromName('BEETS RED 25LB', 1, 'lb', 'each', catalog), 0.04);
  assert.equal(suggestedFactorFromName('GOLDEN BEETS', 25, 'each', 'lb', catalog), null);
  assert.equal(suggestedFactorFromName('BEETS RED 25LB', 25, 'lb', 'kg', catalog), null);
});
