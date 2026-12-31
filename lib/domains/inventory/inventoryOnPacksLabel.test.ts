import assert from 'node:assert/strict';
import test from 'node:test';
import { inventoryCardPackCountLabel } from '@/lib/domains/inventory/itemSettingsUnitLabels';

test('inventory card On packs labels measure pack units as case / cases', () => {
  assert.equal(inventoryCardPackCountLabel('1', 1, 'lb'), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'lb'), '2 cases');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'kg'), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'kg'), '2 cases');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'oz'), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'oz'), '2 cases');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'L'), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'L'), '2 cases');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'each'), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'each'), '2 cases');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'bag'), '1 bag');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'flat'), '2 flats');
  assert.equal(inventoryCardPackCountLabel('3', 3, 'bushel'), '3 bushels');
  assert.equal(inventoryCardPackCountLabel('1', 1, null), '1 case');
});
