import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import { ProductionActiveBomPanel } from '@/components/features/production/ProductionActiveBomPanel';
import { ProductionDashboardHeader } from '@/components/features/production/ProductionDashboardHeader';
import { ProductionRecipeCatalogSection } from '@/components/features/production/ProductionRecipeCatalogSection';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';
import type { RecipeFusionResult } from '@/lib/types';

const READY_ID = 'recipe-ready-40';
const BELOW_ID = 'recipe-below-53';

const emptyCatalog: KitchenRecipeDefinition[] = [];

const ready: RecipeFusionResult = {
  id: READY_ID,
  recipeName: 'Tomato soup',
  category: 'Soup',
  ingredientsUsed: [
    { name: 'Tomatoes', quantity: '2 kg', department: 'PRODUCE', estimatedCost: 4 },
  ],
  portionSize: '310 g',
  portionWeightGrams: 310,
  estimatedYield: '40 portions',
  estimatedCost: 4,
  targetRetailPrice: 8,
  grossMarginPct: 55,
  instructions: ['Simmer.'],
  prepTimeMinutes: 20,
  createdAt: '2026-12-10T00:00:00.000Z',
};

const belowPar: RecipeFusionResult = {
  ...ready,
  id: BELOW_ID,
  recipeName: 'Day-old bread',
  category: 'Bakery / Bread',
  estimatedYield: '53 portions',
  estimatedCost: 0,
  grossMarginPct: 10,
};

function installDom(): () => void {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousHtmlElement = globalThis.HTMLElement;
  const previousNode = globalThis.Node;
  const view = dom.window;
  globalThis.window = view as unknown as Window & typeof globalThis;
  globalThis.document = view.document;
  globalThis.HTMLElement = view.HTMLElement;
  globalThis.Node = view.Node;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return () => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.HTMLElement = previousHtmlElement;
    globalThis.Node = previousNode;
  };
}

function statValue(panel: Element, label: string): { text: string; className: string } {
  const labelNode = [...panel.querySelectorAll('p')].find((node) => node.textContent === label);
  const value = labelNode?.parentElement?.querySelector('p.font-mono');
  return { text: value?.textContent?.trim() ?? '', className: value?.className ?? '' };
}

function ProductionSummaryHarness() {
  const [editRecipeId, setEditRecipeId] = useState<string | null>(null);
  return createElement(
    'div',
    null,
    createElement(ProductionDashboardHeader, {
      mobileSection: 'bom',
      onMobileSectionChange: () => {},
      canEditBom: true,
      canExecuteBom: true,
      onNewBom: () => {},
      onExecuteBatch: () => {},
      onScrollToCatalog: () => {},
      onPrintLabels: () => {},
      labelPrintEnabled: true,
    }),
    createElement(ProductionActiveBomPanel, {
      recipes: [ready, belowPar],
      initialManufacturingCatalog: emptyCatalog,
      canEditRecipes: true,
      onEditRecipe: (recipe) => {
        setEditRecipeId(recipe.id);
      },
    }),
    createElement(ProductionRecipeCatalogSection, {
      savedRecipeCount: 2,
      recipes: [ready, belowPar],
      selectedCategory: 'ALL',
      onCategoryChange: () => {},
      searchQuery: '',
      onSearchQueryChange: () => {},
      canExecuteBom: false,
      onExecuteBatch: () => {},
    }),
    createElement('output', { id: 'edit-recipe-id' }, editRecipeId ?? '')
  );
}

test('active BOM summary, recipe edit, header actions, and full catalog toggle', async () => {
  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  const catalog = readFileSync(
    'components/features/production/ProductionRecipeCatalogSection.tsx',
    'utf8'
  );
  assert.match(header, /grid-cols-2/);
  assert.match(header, /col-span-2/);
  assert.equal(header.includes('overflow-x-auto'), false);
  assert.match(header, /bg-amber-400\/90/);
  assert.match(dashboard, /ProductionActiveBomPanel/);
  assert.match(dashboard, /setEditRecipeId\(recipe\.id\)/);
  assert.match(dashboard, /ProductionRecipeCatalogSection/);
  assert.match(catalog, /Full recipe catalog/);
  assert.match(catalog, /<details/);

  const restore = installDom();
  const root: Root = createRoot(document.getElementById('root') as HTMLElement);
  try {
    await act(async () => {
      root.render(createElement(ProductionSummaryHarness));
    });

    const panelHeading = [...document.querySelectorAll('h2')].find(
      (node) => node.textContent === 'Active BOM'
    );
    const panel = panelHeading?.closest('section');
    assert.ok(panel, 'Active BOM card');

    const total = statValue(panel, 'Total recipes');
    const below = statValue(panel, 'Below par / needs prep');
    const yieldStat = statValue(panel, 'Total projected yield');
    const margin = statValue(panel, 'Avg. margin');
    assert.equal(total.text, '2');
    assert.match(total.className, /text-white/);
    assert.equal(below.text, '1');
    assert.match(below.className, /text-rose-400/);
    assert.equal(yieldStat.text, '93 portions');
    assert.match(yieldStat.className, /font-mono/);
    assert.match(yieldStat.className, /text-emerald-300/);
    assert.equal(margin.text, '55.0%');
    assert.match(margin.className, /font-mono/);
    assert.match(margin.className, /text-emerald-400/);

    const readyRow = [...panel.querySelectorAll('li')].find((row) =>
      row.textContent?.includes('Tomato soup')
    );
    assert.ok(readyRow, 'ready recipe row');
    assert.match(readyRow.textContent ?? '', /40 portions/);
    assert.match(readyRow.textContent ?? '', /Soup/);
    assert.match(readyRow.textContent ?? '', /Ready/);
    const belowRow = [...panel.querySelectorAll('li')].find((row) =>
      row.textContent?.includes('Day-old bread')
    );
    assert.ok(belowRow, 'below-par recipe row');
    assert.match(belowRow.textContent ?? '', /53 portions/);
    assert.match(belowRow.textContent ?? '', /Below par/);

    const edit = [...readyRow.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Edit')
    );
    assert.ok(edit, 'Edit on the recipe row');
    await act(async () => {
      edit.click();
    });
    assert.equal(document.getElementById('edit-recipe-id')?.textContent, READY_ID);

    const toolbar = document.querySelector('[aria-label="Production actions"]');
    assert.ok(toolbar, 'production actions');
    const labels = [...toolbar.querySelectorAll('button')].map((button) =>
      button.textContent?.replace(/\s+/g, ' ').trim()
    );
    assert.equal(labels.includes('New BOM'), true);
    assert.equal(labels.includes('Execute batch'), true);
    assert.equal(labels.includes('Print labels'), true);
    assert.match(toolbar.className, /grid-cols-2/);
    const execute = [...toolbar.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Execute batch')
    );
    assert.match(execute?.className ?? '', /bg-amber-400\/90/);

    const catalogDetails = document.getElementById('recipe-catalog');
    assert.equal(catalogDetails?.tagName, 'DETAILS');
    assert.equal(catalogDetails?.hasAttribute('open'), false);
    const summary = catalogDetails?.querySelector('summary');
    assert.ok(summary, 'full catalog summary');
    assert.match(summary.textContent ?? '', /Full recipe catalog|Recipe catalog/);
    await act(async () => {
      summary.click();
    });
    assert.equal(catalogDetails?.hasAttribute('open'), true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
  }
});
