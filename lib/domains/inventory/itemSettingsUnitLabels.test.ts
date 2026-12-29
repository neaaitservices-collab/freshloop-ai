import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatFractionalCases } from '@/lib/domains/receiving/yieldPricing';
import {
  formatFractionalPurchaseContainers,
  inventoryCardMeasureUnit,
  inventoryCardPackCountLabel,
  inventoryCardSellableUnitLabel,
  overviewSaveTouchesPricingUnit,
  overviewTypeLabelFromPricingUnit,
  purchaseContainerCountLabel,
  purchaseContainerCountPhrase,
  purchaseContainerNoun,
  purchaseDecimalCaption,
  sellableUnitLabel,
} from '@/lib/domains/inventory/itemSettingsUnitLabels';

const PRICING_OPTIONS = [
  { value: 'each', label: 'Each (each)' },
  { value: 'lb', label: 'Pound (lb)' },
  { value: 'kg', label: 'Kilogram (kg)' },
  { value: 'flat', label: 'Flat (flat)' },
  { value: 'bag', label: 'Bag (bag)' },
  { value: 'case', label: 'Case (case)' },
] as const;

test('Overview Type label matches the Pricing Unit select label', () => {
  assert.equal(overviewTypeLabelFromPricingUnit('each', PRICING_OPTIONS), 'Each (each)');
  assert.equal(overviewTypeLabelFromPricingUnit('lb', PRICING_OPTIONS), 'Pound (lb)');
  assert.equal(overviewTypeLabelFromPricingUnit('kg', PRICING_OPTIONS), 'Kilogram (kg)');
});

test('Overview Type label follows a Pricing unit change in the same modal', () => {
  const before = overviewTypeLabelFromPricingUnit('each', PRICING_OPTIONS);
  const after = overviewTypeLabelFromPricingUnit('lb', PRICING_OPTIONS);
  assert.equal(before, 'Each (each)');
  assert.equal(after, 'Pound (lb)');
  assert.notEqual(after, before);
});

test('purchase container nouns cover flat, bag, bushel, case, and each', () => {
  assert.deepEqual(purchaseContainerNoun('flat'), { singular: 'flat', plural: 'flats' });
  assert.deepEqual(purchaseContainerNoun('bag'), { singular: 'bag', plural: 'bags' });
  assert.deepEqual(purchaseContainerNoun('bushel'), { singular: 'bushel', plural: 'bushels' });
  assert.deepEqual(purchaseContainerNoun('case'), { singular: 'case', plural: 'cases' });
  assert.deepEqual(purchaseContainerNoun('each'), { singular: 'each', plural: 'each' });
});

test('purchase container counts use singular and plural', () => {
  assert.equal(purchaseContainerCountLabel('1', 1, 'flat'), '1 flat');
  assert.equal(purchaseContainerCountLabel('2', 2, 'flat'), '2 flats');
  assert.equal(purchaseContainerCountLabel('1', 1, 'bag'), '1 bag');
  assert.equal(purchaseContainerCountLabel('3', 3, 'bag'), '3 bags');
  assert.equal(purchaseContainerCountLabel('1', 1, 'bushel'), '1 bushel');
  assert.equal(purchaseContainerCountLabel('4', 4, 'bushel'), '4 bushels');
  assert.equal(purchaseContainerCountLabel('1', 1, 'case'), '1 case');
  assert.equal(purchaseContainerCountLabel('2', 2, 'case'), '2 cases');
  assert.equal(purchaseContainerCountLabel('1', 1, 'each'), '1 each');
  assert.equal(purchaseContainerCountLabel('2', 2, 'each'), '2 each');
});

test('missing pack unit falls back to case / cases and units', () => {
  assert.deepEqual(purchaseContainerNoun(null), { singular: 'case', plural: 'cases' });
  assert.deepEqual(purchaseContainerNoun(''), { singular: 'case', plural: 'cases' });
  assert.deepEqual(purchaseContainerNoun('   '), { singular: 'case', plural: 'cases' });
  assert.equal(sellableUnitLabel(null, null), 'units');
  assert.equal(sellableUnitLabel('', ''), 'units');
  assert.equal(purchaseContainerCountLabel('2', 2, null), '2 cases');
});

test('sellable unit prefers Pricing split-into, then pack unit', () => {
  assert.equal(sellableUnitLabel('each', 'flat'), 'each');
  assert.equal(sellableUnitLabel('lb', 'lb'), 'lb');
  assert.equal(sellableUnitLabel('', 'kg'), 'kg');
});

test('fractional purchase labels keep case math and swap only the noun', () => {
  const math = formatFractionalCases(8, 12);
  const labeled = formatFractionalPurchaseContainers(8, 12, 'flat', 'each');
  assert.equal(labeled.decimal, math.decimal);
  assert.equal(labeled.primary, math.primary.replace(/\bcases\b/g, 'flats').replace(/\bcase\b/g, 'flat'));
  assert.equal(labeled.detail, '8 of 12 each per flat');
  assert.equal(formatFractionalPurchaseContainers(24, 12, 'flat', 'each').detail, '24 each');
  assert.equal(purchaseDecimalCaption(labeled.decimal, 'flat'), `${math.decimal} flat decimal`);
  assert.equal(formatFractionalPurchaseContainers(24, 12, null).primary, formatFractionalCases(24, 12).primary);
  assert.equal(formatFractionalPurchaseContainers(24, 12, null).detail, '24 units');
  assert.equal(purchaseContainerCountPhrase('flat'), 'flats');
  assert.equal(purchaseContainerCountPhrase('each'), 'each counts');
  assert.equal(purchaseContainerCountPhrase('lb'), 'lb');
  assert.equal(purchaseContainerCountPhrase('kg'), 'kg');
  assert.equal(purchaseContainerCountPhrase(null), 'cases');
});

test('purchase container counts cover zero and decimal quantities', () => {
  assert.equal(purchaseContainerCountLabel('0', 0, 'flat'), '0 flats');
  assert.equal(purchaseContainerCountLabel('0', 0, 'bag'), '0 bags');
  assert.equal(purchaseContainerCountLabel('0.5', 0.5, 'flat'), '0.5 flats');
  assert.equal(purchaseContainerCountLabel('1.5', 1.5, 'bag'), '1.5 bags');
  assert.equal(purchaseContainerCountLabel('3.96', 3.96, 'case'), '3.96 cases');
  assert.equal(purchaseContainerCountLabel('0', 0, null), '0 cases');
  assert.equal(purchaseContainerCountLabel('2.25', 2.25, 'each'), '2.25 each');
});

test('inventory card labels use pack and yield units with case/units fallback', () => {
  assert.equal(inventoryCardPackCountLabel('2', 2, 'flat'), '2 flats');
  assert.equal(inventoryCardPackCountLabel('1', 1, 'bag'), '1 bag');
  assert.equal(inventoryCardPackCountLabel('3', 3, 'bushel'), '3 bushels');
  assert.equal(inventoryCardPackCountLabel('2', 2, null), '2 cases');
  assert.equal(inventoryCardSellableUnitLabel('each'), 'each');
  assert.equal(inventoryCardSellableUnitLabel('lb'), 'lb');
  assert.equal(inventoryCardSellableUnitLabel(null), 'units');
  assert.equal(inventoryCardSellableUnitLabel(''), 'units');
});

test('null measure units fall back to legacy unitType like Item Settings', () => {
  assert.equal(inventoryCardMeasureUnit(null, 'LBS'), 'lb');
  assert.equal(inventoryCardMeasureUnit(null, 'KG'), 'kg');
  assert.equal(inventoryCardMeasureUnit(null, 'LITER'), 'L');
  assert.equal(inventoryCardMeasureUnit(null, 'UNIT'), 'each');
  assert.equal(inventoryCardSellableUnitLabel(null, 'LBS'), 'lb');
  assert.equal(inventoryCardSellableUnitLabel(null, 'KG'), 'kg');
  assert.equal(inventoryCardSellableUnitLabel(null, 'UNIT'), 'each');
  assert.equal(inventoryCardSellableUnitLabel('', 'LBS'), 'lb');
  assert.equal(inventoryCardPackCountLabel('2', 2, null), '2 cases');
  assert.equal(inventoryCardSellableUnitLabel('lb', 'UNIT'), 'lb');
});

test('blank yield unit keeps LOAF and TUB stock labels', () => {
  assert.equal(inventoryCardSellableUnitLabel(null, 'LOAF'), 'loaves');
  assert.equal(inventoryCardSellableUnitLabel('', 'LOAF'), 'loaves');
  assert.equal(inventoryCardSellableUnitLabel(null, 'TUB'), 'tubs');
  assert.equal(inventoryCardSellableUnitLabel('', 'TUB'), 'tubs');
  assert.equal(inventoryCardSellableUnitLabel('each', 'LOAF'), 'each');
});

test('InventoryDataGrid uses pack and sellable unit labels on cards and table', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  assert.match(grid, /inventoryCardPackCountLabel/);
  assert.match(grid, /inventoryCardSellableUnitLabel/);
  assert.match(grid, /On packs/);
  assert.equal(grid.includes('On cases'), false);
  assert.equal(grid.includes('stockUnitLabel'), false);
  assert.match(grid, /packMeasureUnit/);
  assert.match(grid, /yieldMeasureUnit/);
  assert.match(grid, /inventoryCardSellableUnitLabel\(row\.yieldMeasureUnit, row\.unitType\)/);
  assert.equal(grid.includes('row.packMeasureUnit,\n                  row.unitType'), false);
  assert.equal(grid.includes('row.packMeasureUnit,\n                        row.unitType'), false);
});

test('Overview save keys do not include Pricing unit fields', () => {
  assert.equal(
    overviewSaveTouchesPricingUnit([
      'name',
      'barcode',
      'department',
      'supplier',
      'origin',
      'pullSensitivityDays',
      'parCases',
    ]),
    false
  );
  assert.equal(overviewSaveTouchesPricingUnit(['packMeasureUnit']), true);
  assert.equal(overviewSaveTouchesPricingUnit(['productType', 'unitType']), true);
});

test('ItemSettingsModal Overview Type mirrors Pricing packUnit and save stays off unit fields', () => {
  const modal = readFileSync('components/features/inventory/ItemSettingsModal.tsx', 'utf8');
  const workspace = readFileSync('components/features/inventory/AdminInventoryWorkspace.tsx', 'utf8');
  assert.match(modal, /overviewTypeLabelFromPricingUnit\(packUnit, unitCatalog\.options\)/);
  assert.match(modal, /Set in Pricing\./);
  assert.equal(modal.includes('value={row.productType}'), false);
  assert.match(modal, /purchaseContainerNoun\(packUnit\)/);
  assert.match(modal, /sellableUnitLabel\(yieldUnit, packUnit\)/);

  const saveStart = modal.indexOf('onSaveMetadata({');
  assert.ok(saveStart !== -1);
  const saveSlice = modal.slice(saveStart, saveStart + 700);
  assert.equal(saveSlice.includes('packMeasureUnit'), false);
  assert.equal(saveSlice.includes('yieldMeasureUnit'), false);
  assert.equal(saveSlice.includes('productType'), false);
  assert.equal(saveSlice.includes('unitType'), false);
  assert.equal(saveSlice.includes('retailUnit'), false);

  const metaStart = workspace.indexOf('onSaveMetadata={async (payload) => {');
  assert.ok(metaStart !== -1);
  const metaSlice = workspace.slice(metaStart, metaStart + 900);
  assert.equal(metaSlice.includes('packMeasureUnit'), false);
  assert.equal(metaSlice.includes('productType'), false);
  assert.equal(metaSlice.includes('unitType'), false);
});
