import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canShowDeliUnitPrice,
  deliLabelUnitPriceLine,
  formatDeliUnitPricePer100gCad,
  resolvePortionWeightGrams,
} from '@/lib/domains/labels/deliLabelUnitPrice';
import { parsePortionWeightGrams } from '@/lib/domains/labels/portionWeightGrams';
import { SAMPLE_DELI_LABEL_RECIPE } from '@/lib/domains/labels/sampleLabelRecipe';
import { conversionFactor } from '@/lib/domains/receiving/units';
import type { RecipeFusionResult } from '@/lib/types';

function requireCatalogGrams(unit: 'lb' | 'oz'): number {
  const factor = conversionFactor(unit, 'g');
  if (factor == null || !(factor > 0)) {
    throw new Error(`missing ${unit} to g catalog factor`);
  }
  return factor;
}

test('unit price per 100 g uses portion retail price and portion grams', () => {
  const line = deliLabelUnitPriceLine({
    targetRetailPrice: 7.99,
    portionWeightGrams: 310,
    portionSize: '~310 g',
    estimatedYield: '8 portions',
  });
  assert.equal(line, '$2.58 / 100 g');
  assert.equal(formatDeliUnitPricePer100gCad(7.99, 310), '2.58');
});

test('unit price is hidden when portion weight is unknown', () => {
  const recipe: Pick<
    RecipeFusionResult,
    'targetRetailPrice' | 'portionWeightGrams' | 'portionSize' | 'estimatedYield'
  > = {
    targetRetailPrice: 5,
    portionWeightGrams: null,
    portionSize: null,
    estimatedYield: '4 portions',
  };
  assert.equal(resolvePortionWeightGrams(recipe), null);
  assert.equal(deliLabelUnitPriceLine(recipe), null);
  assert.equal(canShowDeliUnitPrice(recipe), false);
});

test('sample preview recipe supports unit price toggle', () => {
  assert.equal(canShowDeliUnitPrice(SAMPLE_DELI_LABEL_RECIPE), true);
  assert.match(deliLabelUnitPriceLine(SAMPLE_DELI_LABEL_RECIPE) ?? '', /\/ 100 g/);
});

test('lb and oz portion weights show a per-100 g unit price', () => {
  const lbGrams = requireCatalogGrams('lb');
  const ozGrams = requireCatalogGrams('oz');
  const lbLine = deliLabelUnitPriceLine({
    targetRetailPrice: 9.08,
    portionWeightGrams: null,
    portionSize: '2 lb loaf',
    estimatedYield: '1 loaf',
  });
  const lbAmount = formatDeliUnitPricePer100gCad(9.08, 2 * lbGrams);
  assert.equal(typeof lbAmount, 'string');
  assert.equal(lbLine, `$${lbAmount} / 100 g`);

  const ozLine = deliLabelUnitPriceLine({
    targetRetailPrice: 3.5,
    portionWeightGrams: null,
    portionSize: null,
    estimatedYield: '8 oz portion',
  });
  const ozAmount = formatDeliUnitPricePer100gCad(3.5, 8 * ozGrams);
  assert.equal(parsePortionWeightGrams('8 oz portion'), 8 * ozGrams);
  assert.equal(typeof ozAmount, 'string');
  assert.equal(ozLine, `$${ozAmount} / 100 g`);
});

test('unknown unit keeps the per-100 g line hidden', () => {
  const recipe: Pick<
    RecipeFusionResult,
    'targetRetailPrice' | 'portionWeightGrams' | 'portionSize' | 'estimatedYield'
  > = {
    targetRetailPrice: 6.5,
    portionWeightGrams: null,
    portionSize: '3 each',
    estimatedYield: '2 packs',
  };
  assert.equal(parsePortionWeightGrams('3 each'), null);
  assert.equal(parsePortionWeightGrams('2 packs'), null);
  assert.equal(resolvePortionWeightGrams(recipe), null);
  assert.equal(deliLabelUnitPriceLine(recipe), null);
  assert.equal(canShowDeliUnitPrice(recipe), false);
});