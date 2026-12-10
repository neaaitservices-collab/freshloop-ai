import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canShowDeliUnitPrice,
  deliLabelUnitPriceLine,
  formatDeliUnitPricePer100gCad,
  resolvePortionWeightGrams,
} from '@/lib/domains/labels/deliLabelUnitPrice';
import { SAMPLE_DELI_LABEL_RECIPE } from '@/lib/domains/labels/sampleLabelRecipe';
import type { RecipeFusionResult } from '@/lib/types';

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