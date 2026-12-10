import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convertCountedQtyToBase,
  productSellableBaseUnit,
} from '@/lib/domains/inventory/countSessions/countUnitConversion';

test('productSellableBaseUnit prefers yield measure unit', () => {
  assert.equal(
    productSellableBaseUnit({ yieldMeasureUnit: 'kg', packMeasureUnit: 'lb', unitType: 'UNIT' }),
    'kg'
  );
});

test('convertCountedQtyToBase converts weight units', () => {
  const base = convertCountedQtyToBase({ quantity: 2, fromUnit: 'kg', baseUnit: 'lb' });
  assert.ok(base > 4.4 && base < 4.5);
});

test('convertCountedQtyToBase rejects cross-type conversion', () => {
  assert.throws(
    () => convertCountedQtyToBase({ quantity: 1, fromUnit: 'kg', baseUnit: 'L' }),
    /measure type/
  );
});