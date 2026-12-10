import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePortionWeightGrams } from '@/lib/domains/labels/portionWeightGrams';

test('parsePortionWeightGrams reads g, kg, and oz phrasing', () => {
  assert.equal(parsePortionWeightGrams('~310 g each'), 310);
  assert.equal(parsePortionWeightGrams('12 oz deli tub'), 12 * 28.3495);
  assert.equal(parsePortionWeightGrams('0.5 kg tray'), 500);
  assert.equal(parsePortionWeightGrams('4 portions'), null);
});