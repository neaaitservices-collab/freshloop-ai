import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('production label printing is wired through lazy modals, the header, and the recipe catalog', () => {
  const flags = readFileSync('components/features/production/productionFeatureFlags.ts', 'utf8');
  assert.match(flags, /isLabelPrintingEnabled/);
  assert.match(flags, /PRODUCTION_DELI_LABEL_PRINT_ENABLED = isLabelPrintingEnabled\(\)/);

  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /LazyDeliLabelModal/);
  assert.match(dashboard, /LazyDeliLabelRecipePickerModal/);
  assert.match(dashboard, /handlePrintLabelsRequest/);
  assert.match(dashboard, /onPrintLabels=\{/);
  assert.match(dashboard, /PRODUCTION_DELI_LABEL_PRINT_ENABLED \? handlePrintLabelsRequest/);
  assert.match(dashboard, /onOpenDeliModal=\{/);
  assert.match(dashboard, /setSelectedDeliRecipe/);
  assert.match(dashboard, /ProductionActiveBomPanel/);
  assert.equal(dashboard.includes('ProductionBomSection'), false);
  assert.match(dashboard, /bomPrintRef/);
  assert.match(dashboard, /getSelectedRecipes\(\)/);
  assert.match(dashboard, /handleBulkPrintDeliLabels\(selected\)/);
  assert.equal(dashboard.includes('Active BOM in Production'), false);

  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.match(header, /Print labels/);
  assert.match(header, /onPrintLabels/);
  assert.match(header, /Catalog/);
  assert.match(header, /Execute batch/);
  assert.equal(header.includes('More production actions'), false);
  assert.equal(header.includes('MoreHorizontal'), false);
  assert.equal(header.includes('ProductionMoreActions'), false);
  assert.equal(header.includes('Active BOM in Production'), false);

  const catalog = readFileSync(
    'components/features/production/ProductionRecipeCatalogSection.tsx',
    'utf8'
  );
  assert.match(catalog, /aria-label="Search recipe catalog"/);
  assert.match(catalog, /onOpenDeliModal/);
  assert.match(catalog, /onExecuteBatch/);
  assert.match(catalog, /Full recipe catalog/);

  const card = readFileSync('components/features/recipes/RecipeCatalogCard.tsx', 'utf8');
  assert.match(card, /Print Deli Tag/);
  assert.match(card, /Execute batch/);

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
  assert.match(dashboard, /if \(catalogRef\.current\)/);
  assert.match(dashboard, /catalogRef\.current\.open = true/);
  assert.match(dashboard, /catalogRef\.current\.scrollIntoView/);
  assert.match(dashboard, /ProductionRecipeCatalogSection/);
  assert.match(dashboard, /ref={catalogRef}/);
});