import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStockLevel, packFieldsPreservingMultiplier } from '@/lib/domains/inventory/stock';
import { catalogDisplayCaseCost } from '@/lib/domains/receiving/yieldPricing';

test('buildStockLevel reloads 15 kg x 1000 / 100 g as 150 sellable units', () => {
  const level = buildStockLevel({
    productId: 'clem',
    name: '15KG CLEMENTINES',
    supplier: 'TONY DEODATO & SONS',
    unitType: 'KG',
    casePackSize: 0.15,
    receivePackSize: 15,
    splitFactor: 100,
    yieldMultiplier: 1000,
    unitCost: 58.25 / 150,
    onHand: 150,
    receiveCaseCost: 58.25,
  });
  assert.equal(level.casePackSize, 150);
  assert.equal(level.receivePackSize, 15);
  assert.equal(level.splitFactor, 100);
  assert.equal(level.yieldMultiplier, 1000);
  assert.equal(level.onHandCases, 1);
});

test('receive pack keeps a stored multiplier and leaves multiplier 1 unchanged', () => {
  const kept = packFieldsPreservingMultiplier({
    packSize: 15,
    splitFactor: 100,
    storedMultiplier: 1000,
  });
  assert.equal(kept.casePackSize, 150);
  assert.equal(kept.receivePackSize, 15);
  assert.equal(kept.splitFactor, 100);

  const plain = packFieldsPreservingMultiplier({
    packSize: 15,
    splitFactor: 100,
    storedMultiplier: null,
  });
  assert.equal(plain.casePackSize, 0.15);
});

test('catalog grid case cost multiplies pack size by the yield multiplier', () => {
  const unitCost = 58.25 / 150;
  const pack = 15;
  const multiplier = 1000;
  const split = 100;
  const withMultiplier = catalogDisplayCaseCost({
    receiveCaseCost: null,
    standardCost: unitCost,
    packSize: pack * multiplier,
    splitFactor: split,
  });
  const withoutMultiplier = catalogDisplayCaseCost({
    receiveCaseCost: null,
    standardCost: unitCost,
    packSize: pack,
    splitFactor: split,
  });
  assert.ok(withMultiplier != null && Math.abs(withMultiplier - 58.25) < 0.02);
  assert.ok(withoutMultiplier != null && withoutMultiplier < 1);
});
