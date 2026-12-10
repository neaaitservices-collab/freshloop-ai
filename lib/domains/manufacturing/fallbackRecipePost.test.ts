import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectManufacturingCatalog } from '@/lib/domains/manufacturing/buildCatalog';
import {
  isDatabaseUnreachableError,
  isFallbackRecipeId,
} from '@/lib/domains/manufacturing/fallbackRecipes';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';

const saved: KitchenRecipeDefinition[] = [
  {
    recipeId: 'db-1',
    recipeName: 'Saved soup',
    category: 'Soup',
    outputProductId: 'out',
    outputProductName: 'Soup',
    standardBatchYield: 4,
    outputUnit: 'TUB',
    targetRetailPrice: 5,
    prepTimeMinutes: 10,
    laborHours: 0,
    laborRatePerHour: 0,
    packagingCostPerUnit: 0,
    bom: [],
    fallback: false,
    readOnly: false,
  },
];

test('fallback recipe ids are rejected as display-only ids', () => {
  assert.equal(isFallbackRecipeId('rec-panzanella-001'), true);
  assert.equal(isFallbackRecipeId('rec-001'), true);
  assert.equal(isFallbackRecipeId('rec-guacamole-003'), true);
  assert.equal(isFallbackRecipeId('db-recipe'), false);
  assert.equal(isDatabaseUnreachableError(Object.assign(new Error('no'), { code: 'P1001' })), true);
  assert.equal(isDatabaseUnreachableError(Object.assign(new Error('missing'), { code: 'P2025' })), false);
});

test('an empty or missing recipe list is not a fallback catalog', () => {
  assert.deepEqual(selectManufacturingCatalog({ error: null, saved: [] }), []);
  assert.deepEqual(selectManufacturingCatalog({ error: null, saved }), saved);
  assert.throws(
    () =>
      selectManufacturingCatalog({
        error: Object.assign(new Error('Record not found'), { code: 'P2025' }),
        saved: [],
      }),
    (error: unknown) => !isDatabaseUnreachableError(error)
  );
});

test('a connection error does not return demo recipes', () => {
  assert.throws(
    () =>
      selectManufacturingCatalog({
        error: Object.assign(new Error("Can't reach database server"), { code: 'P1001' }),
        saved: [],
      }),
    (error: unknown) => isDatabaseUnreachableError(error)
  );
  const catalog = readFileSync('lib/domains/manufacturing/buildCatalog.ts', 'utf8');
  assert.equal(catalog.includes('FALLBACK_RECIPES'), false);
  assert.equal(catalog.includes('mapFallbackToKitchenRecipe'), false);
});

test('execute path rejects fallback ids before a stock write, and the UI hides execute', () => {
  const execute = readFileSync('lib/domains/manufacturing/executeBatch.ts', 'utf8');
  const rejectAt = execute.indexOf('isFallbackRecipeId(recipeId)');
  const lookupAt = execute.indexOf('prisma.recipe.findUnique');
  const writeAt = execute.indexOf('prisma.$transaction');
  assert.ok(rejectAt > 0 && rejectAt < lookupAt && lookupAt < writeAt);
  assert.equal(execute.includes('FALLBACK_RECIPES'), false);
  assert.match(execute, /Recipe not found/);

  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(modal, /Recipes unavailable, retry/);
  assert.match(modal, />\s*Retry\s*</);
  assert.match(modal, /batchActionLabel\(/);
  assert.match(modal, /sm:hidden/);
  assert.equal(modal.includes('KITCHEN_RECIPES_CATALOG'), false);
  for (const demoId of ['rec-panzanella-001', 'rec-parfait-002', 'rec-guacamole-003']) {
    assert.equal(modal.includes(demoId), false, demoId);
  }
  assert.match(modal, /!catalogUnavailable && selectedRecipe && !completedBatch/);

  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.match(header, /canExecuteBom \?/);
  assert.match(header, /Execute batch/);
  assert.equal(header.includes('Execute BOM'), false);

  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /canExecuteProductionBatch\(activeUser\?\.role\) && !manufacturingReadOnly/);
  assert.match(dashboard, /ProductionActiveBomPanel/);
  const panel = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.equal(panel.includes('Execute batch'), false);
});

test('production execute stays hidden while the manufacturing catalog is read-only', () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /manufacturingCatalogIsReadOnly\(initialBootstrap\?\.manufacturingRecipes\)/);
  assert.match(dashboard, /setManufacturingReadOnly\(manufacturingCatalogIsReadOnly\(nextCatalog\)\)/);
  assert.match(dashboard, /canExecuteProductionBatch\(activeUser\?\.role\) && !manufacturingReadOnly/);
  assert.match(dashboard, /canExecuteBom=\{canExecuteBom\}/);
  assert.match(dashboard, /ProductionActiveBomPanel/);
  const panel = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.equal(panel.includes('Execute batch'), false);

  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.match(header, /\{canExecuteBom \? \(/);
  assert.match(header, /Execute batch/);

  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(modal, /Recipes unavailable, retry/);
  assert.match(modal, />\s*Retry\s*</);
});
