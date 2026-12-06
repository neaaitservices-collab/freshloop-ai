import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Department } from '@prisma/client';
import {
  RecipeDepartmentError,
  computeRecipeCatalogFields,
  inferDepartmentFromRecipeCategory,
  normalizeRecipeDepartment,
  suggestRecipeRetailPrices,
} from '@/lib/domains/manufacturing/recipeCatalogProduct';
import { assertValidProductionOutputDepartment } from '@/lib/domains/manufacturing/departmentStockLocation';
import { buildStockLevel } from '@/lib/domains/inventory/stock';

test('normalizeRecipeDepartment resolves enum codes, labels, and aliases without duplicates', () => {
  assert.equal(normalizeRecipeDepartment('PRODUCE'), Department.PRODUCE);
  assert.equal(normalizeRecipeDepartment('produce'), Department.PRODUCE);
  assert.equal(normalizeRecipeDepartment('Produce'), Department.PRODUCE);
  assert.equal(normalizeRecipeDepartment('Bakery'), Department.BAKERY);
  assert.equal(normalizeRecipeDepartment('deli'), Department.DELI_KITCHEN);
  assert.equal(normalizeRecipeDepartment('Deli / Production'), Department.DELI_KITCHEN);
  assert.equal(normalizeRecipeDepartment('Beer & Alcohol'), Department.BEER_ALCOHOL);
  assert.equal(normalizeRecipeDepartment('  dairy  '), Department.DAIRY);

  assert.throws(
    () => normalizeRecipeDepartment('UNKNOWN_DEPT'),
    (error: unknown) =>
      error instanceof RecipeDepartmentError && error.code === 'INVALID_RECIPE_DEPARTMENT'
  );
});

test('inferDepartmentFromRecipeCategory maps categories to canonical catalog departments', () => {
  assert.equal(inferDepartmentFromRecipeCategory('Bakery'), Department.BAKERY);
  assert.equal(inferDepartmentFromRecipeCategory('Salad / Panzanella'), Department.PRODUCE);
  assert.equal(inferDepartmentFromRecipeCategory('Parfait'), Department.DAIRY);
  assert.equal(inferDepartmentFromRecipeCategory('House Sauce'), Department.PANTRY);
  assert.equal(inferDepartmentFromRecipeCategory('Soup'), Department.DELI_KITCHEN);
  assert.equal(normalizeRecipeDepartment(undefined, 'Bakery'), Department.BAKERY);
});

test('suggestRecipeRetailPrices applies Unit Cost / 0.65 (35%) and Unit Cost / 0.60 (40%)', () => {
  const prices = suggestRecipeRetailPrices(3.25);
  assert.equal(prices.margin35, Number((3.25 / 0.65).toFixed(2)));
  assert.equal(prices.margin40, Number((3.25 / 0.6).toFixed(2)));
  assert.deepEqual(suggestRecipeRetailPrices(0), { margin35: null, margin40: null });
});

test('computeRecipeCatalogFields applies Pack Size / Yield Divisor and margin formulas', () => {
  const fields = computeRecipeCatalogFields({
    yieldPortions: 10,
    packSize: 20,
    splitFactor: 2,
    ingredientCost: 15,
    laborHours: 0.5,
    laborRatePerHour: 20,
    packagingCostPerUnit: 0.5,
    targetMarginPct: 40,
  });

  // Batch cost = 15 (ingredients) + 10 (labor) + 5 (packaging) = 30 -> unitCost = 3.00
  assert.equal(fields.receivePackSize, 20);
  assert.equal(fields.splitFactor, 2);
  assert.equal(fields.casePackSize, 10);
  assert.equal(fields.totalBatchCost, 30);
  assert.equal(fields.unitCost, 3);
  assert.equal(fields.suggestedPrice35, Number((3 / 0.65).toFixed(2)));
  assert.equal(fields.suggestedPrice40, 5);
  assert.equal(fields.retailPrice, 5);
  assert.equal(fields.targetMargin, 0.4);
});

test('buildStockLevel keeps manufactured output visible but off vendor par alerts', () => {
  const level = buildStockLevel({
    productId: 'sku-mfg',
    name: 'House Soup',
    supplier: 'In-House Production',
    unitType: 'UNIT',
    casePackSize: 4,
    unitCost: 3.25,
    onHand: 0,
    productionQty: 8,
    isManufactured: true,
    parCases: 10,
  });
  assert.equal(level.productionQty, 8);
  assert.equal(level.onHand, 0);
  assert.equal(level.low, false);
  assert.equal(level.orderCost, 0);
  assert.equal(level.orderCases, 0);
});

test('manual recipe creator accepts integer pack size and yield divisor steps', () => {
  const modal = readFileSync('components/features/recipes/ManualRecipeCreatorModal.tsx', 'utf8');
  const packBlock = modal.slice(
    modal.indexOf('Pack Size'),
    modal.indexOf('Yield Divisor') + 80
  );
  assert.equal(packBlock.includes('step="0.5"'), false);
  assert.match(packBlock, /step="any"/);
});

test('recipe PATCH uses findOrLinkRecipeOutputProduct inside the transaction', () => {
  const route = readFileSync('app/api/recipes/[id]/route.ts', 'utf8');
  assert.match(route, /findOrLinkRecipeOutputProduct\(tx/);
  assert.match(route, /outputProductId: outputProduct\.id/);
});

test('production modal preserves batch form state on ingredient refresh', () => {
  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(modal, /mergeKitchenStockIntoCatalog/);
  assert.match(modal, /loadCatalog\('ingredients'\)/);
  assert.match(modal, /formSessionReadyRef/);
  assert.match(modal, /productionNotes/);
  assert.match(modal, /customWeights/);
});

test('assertValidProductionOutputDepartment allows any valid catalog department', () => {
  for (const dept of Object.values(Department)) {
    assert.doesNotThrow(() => assertValidProductionOutputDepartment(dept));
  }
  assert.throws(() =>
    assertValidProductionOutputDepartment('NOT_A_DEPARTMENT' as Department)
  );
});
