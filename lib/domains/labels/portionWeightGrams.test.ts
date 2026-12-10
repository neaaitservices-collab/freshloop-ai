import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePortionWeightGrams } from '@/lib/domains/labels/portionWeightGrams';
import { conversionFactor } from '@/lib/domains/receiving/units';

function requireCatalogGrams(unit: 'lb' | 'oz'): number {
  const factor = conversionFactor(unit, 'g');
  if (factor == null || !(factor > 0)) {
    throw new Error(`missing ${unit} to g catalog factor`);
  }
  return factor;
}

test('parsePortionWeightGrams reads g, kg, and oz phrasing', () => {
  const ozToGrams = requireCatalogGrams('oz');
  assert.equal(parsePortionWeightGrams('~310 g each'), 310);
  assert.equal(parsePortionWeightGrams('12 oz deli tub'), 12 * ozToGrams);
  assert.equal(parsePortionWeightGrams('0.5 kg tray'), 500);
  assert.equal(parsePortionWeightGrams('4 portions'), null);
});

test('parsePortionWeightGrams uses 453.592 g/lb and 28.3495 g/oz when the catalog factor is missing', () => {
  const missingCatalog = () => null;
  assert.equal(parsePortionWeightGrams('1 lb loaf', missingCatalog), 453.592);
  assert.equal(parsePortionWeightGrams('2 lbs', missingCatalog), 2 * 453.592);
  assert.equal(parsePortionWeightGrams('1 oz', missingCatalog), 28.3495);
  assert.equal(parsePortionWeightGrams('4 ounces', missingCatalog), 4 * 28.3495);
});

test('parsePortionWeightGrams converts lb and oz with the store unit catalog', () => {
  const lbToGrams = requireCatalogGrams('lb');
  const ozToGrams = requireCatalogGrams('oz');
  assert.equal(parsePortionWeightGrams('1 lb loaf'), lbToGrams);
  assert.equal(parsePortionWeightGrams('2 lbs'), 2 * lbToGrams);
  assert.equal(parsePortionWeightGrams('0.5 pound'), 0.5 * lbToGrams);
  assert.equal(parsePortionWeightGrams('6 oz cup'), 6 * ozToGrams);
  assert.equal(parsePortionWeightGrams('1.25 ounces'), 1.25 * ozToGrams);
});