import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('production label printing is wired through lazy modals and the BOM panel', () => {
  const flags = readFileSync('components/features/production/productionFeatureFlags.ts', 'utf8');
  assert.equal(flags.includes('PRODUCTION_DELI_LABEL_PRINT_ENABLED = true'), true);

  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /LazyDeliLabelModal/);
  assert.match(dashboard, /LazyDeliLabelRecipePickerModal/);
  assert.match(dashboard, /handlePrintLabelsRequest/);
  assert.match(dashboard, /bomPrintRef/);
  assert.match(dashboard, /onPrintLabelsClick: handlePrintLabelsRequest/);
  assert.match(dashboard, /onPrintDeliLabel: setSelectedDeliRecipe/);

  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.match(header, /Print labels/);
  assert.match(header, /Catalog/);
  assert.equal(header.includes('More production actions'), false);
  assert.equal(header.includes('MoreHorizontal'), false);
  assert.equal(header.includes('ProductionMoreActions'), false);

  const bom = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.match(bom, /Print labels/);
  assert.match(bom, /onPrintLabelsClick/);
  assert.match(bom, /getSelectedRecipes/);
  assert.match(bom, /Print label for/);

  const lazy = readFileSync('components/modals/lazyModals.tsx', 'utf8');
  assert.match(lazy, /LazyDeliLabelRecipePickerModal/);
  assert.match(lazy, /DeliLabelRecipePickerModal/);
  assert.match(lazy, /LazyDeliLabelModal/);
  assert.match(lazy, /DeliLabelModalDynamic = dynamic</);
  assert.match(lazy, /import\('@\/components\/features\/recipes\/DeliLabelModal'\)/);

  const deliModal = readFileSync('components/features/recipes/DeliLabelModal.tsx', 'utf8');
  assert.match(deliModal, /DeliLabelSurface/);
  assert.match(deliModal, /\/api\/admin\/settings\/labels/);
  assert.match(deliModal, /deli-label-print-page/);

  const buyList = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(buyList, /Print order PDF/);
  assert.match(buyList, /window\.print\(\)/);
});

test('catalog header scrolls to the recipe catalog section', () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /scrollToCatalog/);
  assert.match(dashboard, /onScrollToCatalog={scrollToCatalog}/);
  assert.match(dashboard, /ProductionRecipeCatalogSection/);
  assert.match(dashboard, /ref={catalogRef}/);
});