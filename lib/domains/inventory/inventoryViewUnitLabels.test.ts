import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatUnits } from '@/lib/domains/receiving/yieldPricing';
import {
  formatFractionalPurchaseContainers,
  inventoryCardMeasureUnit,
  inventoryCardPackCountLabel,
  inventoryCardSellableUnitLabel,
} from '@/lib/domains/inventory/itemSettingsUnitLabels';

test('inventory view pack counts use flat, bag, and bushel pack units', () => {
  assert.equal(inventoryCardPackCountLabel('1', 1, 'flat'), '1 flat');
  assert.equal(inventoryCardPackCountLabel('2', 2, 'flat'), '2 flats');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'bag'), '1 bag');
  assert.equal(inventoryCardPackCountLabel('3', 3, 'bag'), '3 bags');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'bushel'), '1 bushel');
  assert.equal(inventoryCardPackCountLabel('4', 4, 'bushel'), '4 bushels');
});

test('unset pack unit falls back to cases on inventory views', () => {
  assert.equal(inventoryCardPackCountLabel('1', 1, null), '1 case');
  assert.equal(inventoryCardPackCountLabel('2', 2, null), '2 cases');
  assert.equal(inventoryCardPackCountLabel('2', 2, ''), '2 cases');
  assert.equal(inventoryCardPackCountLabel('2', 2, '   '), '2 cases');
});

test('inventory view sellable labels use lb yield and legacy LOAF/TUB', () => {
  assert.equal(inventoryCardSellableUnitLabel('lb'), 'lb');
  assert.equal(inventoryCardSellableUnitLabel('lb', 'UNIT'), 'lb');
  assert.equal(inventoryCardMeasureUnit('lb', 'LBS'), 'lb');
  assert.equal(inventoryCardSellableUnitLabel(null, 'LOAF'), 'loaves');
  assert.equal(inventoryCardSellableUnitLabel('', 'LOAF'), 'loaves');
  assert.equal(inventoryCardSellableUnitLabel(null, 'TUB'), 'tubs');
  assert.equal(inventoryCardSellableUnitLabel('', 'TUB'), 'tubs');
  assert.equal(inventoryCardSellableUnitLabel('each', 'LOAF'), 'each');
});

test('inventory view pack and sellable labels cover zero and decimal counts', () => {
  assert.equal(inventoryCardPackCountLabel(formatUnits(0), 0, 'flat'), '0 flats');
  assert.equal(inventoryCardPackCountLabel(formatUnits(0), 0, 'bag'), '0 bags');
  assert.equal(inventoryCardPackCountLabel(formatUnits(0), 0, null), '0 cases');
  assert.equal(inventoryCardPackCountLabel(formatUnits(0.5), 0.5, 'flat'), '0.50 flats');
  assert.equal(inventoryCardPackCountLabel(formatUnits(1.5), 1.5, 'bag'), '1.50 bags');
  assert.equal(inventoryCardPackCountLabel(formatUnits(3.96), 3.96, 'bushel'), '3.96 bushels');
  assert.equal(inventoryCardPackCountLabel(formatUnits(2.25), 2.25, null), '2.25 cases');
  assert.equal(formatFractionalPurchaseContainers(0, 12, 'flat', 'lb').detail, '0 of 12 lb per flat');
  assert.equal(formatFractionalPurchaseContainers(8, 12, null, 'lb').detail, '8 of 12 lb per case');
});

test('Clerk and Master-detail inventory views use pack and sellable unit helpers', () => {
  const clerk = readFileSync('components/features/inventory/ClerkStockView.tsx', 'utf8');
  const master = readFileSync('components/features/inventory/InventoryMasterDetail.tsx', 'utf8');

  assert.match(clerk, /inventoryCardSellableUnitLabel\(row\.yieldMeasureUnit, row\.unitType\)/);
  assert.equal(clerk.includes('stockUnitLabel'), false);

  assert.match(master, /inventoryCardSellableUnitLabel\(row\.yieldMeasureUnit, row\.unitType\)/);
  assert.match(master, /inventoryCardPackCountLabel\(/);
  assert.match(master, /row\.packMeasureUnit/);
  assert.equal(master.includes('stockUnitLabel'), false);
  assert.equal(master.includes('} cs'), false);
});
