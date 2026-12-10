import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import { ManualRecipeCreatorModal } from '@/components/features/recipes/ManualRecipeCreatorModal';
import { ProductionRecipeCatalogSection } from '@/components/features/production/ProductionRecipeCatalogSection';
import type { RecipeFusionResult } from '@/lib/types';

const PANZANELLA_ID = 'recipe-edit-42';

const panzanella: RecipeFusionResult = {
  id: PANZANELLA_ID,
  recipeName: 'Tomato panzanella',
  category: 'Salad / Panzanella',
  ingredientsUsed: [
    { name: 'Tomatoes', quantity: '2 kg', department: 'PRODUCE', estimatedCost: 4 },
  ],
  portionSize: '310 g',
  portionWeightGrams: 310,
  estimatedYield: '8 portions',
  estimatedCost: 4,
  targetRetailPrice: 7.5,
  grossMarginPct: 40,
  instructions: ['Toss and chill.'],
  prepTimeMinutes: 20,
  createdAt: '2026-12-10T00:00:00.000Z',
};

const soup: RecipeFusionResult = {
  ...panzanella,
  id: 'recipe-other',
  recipeName: 'Onion soup',
  category: 'Soup',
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
  // Restore the DOM after the click so later tests in this process keep their own document.
  return () => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.HTMLElement = previousHtmlElement;
    globalThis.Node = previousNode;
  };
}

function CatalogEditor() {
  const [editRecipeId, setEditRecipeId] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  return createElement(
    'div',
    null,
    createElement(ProductionRecipeCatalogSection, {
      savedRecipeCount: 2,
      recipes: [panzanella, soup],
      selectedCategory: 'ALL',
      onCategoryChange: () => {},
      searchQuery: 'panzanella',
      onSearchQueryChange: () => {},
      canExecuteBom: false,
      onExecuteBatch: () => {},
      onEditRecipe: (recipe) => {
        setEditRecipeId(recipe.id);
        setIsOpen(true);
      },
    }),
    createElement(ManualRecipeCreatorModal, {
      isOpen,
      editRecipeId,
      onClose: () => {
        setIsOpen(false);
        setEditRecipeId(null);
      },
    })
  );
}

test('clicking Edit on a catalog recipe opens that recipe in the editor', async () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  const modal = readFileSync('components/features/recipes/ManualRecipeCreatorModal.tsx', 'utf8');
  assert.match(dashboard, /setEditRecipeId\(recipe\.id\)/);
  assert.match(dashboard, /setIsCreateRecipeModalOpen\(true\)/);
  assert.match(dashboard, /editRecipeId=\{editRecipeId\}/);
  assert.match(modal, /method: isEditMode \? 'PATCH' : 'POST'/);
  assert.match(modal, /\/api\/recipes\/\$\{editRecipeId\}/);

  const restore = installDom();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/recipes/ingredient-options')) {
      return Response.json({ success: true, options: [] });
    }
    if (url.startsWith('/api/departments')) {
      return Response.json({ success: true, departments: [] });
    }
    if (url.startsWith('/api/recipes')) {
      return Response.json({
        success: true,
        recipes: [
          {
            id: PANZANELLA_ID,
            name: 'Tomato panzanella',
            category: 'Salad / Panzanella',
            yieldPortions: 8,
            instructions: 'Toss and chill.',
            targetRetailPrice: 7.5,
            bomLines: [],
            outputProduct: {
              department: 'DELI_KITCHEN',
              unitType: 'TUB',
              receivePackSize: 8,
              splitFactor: 1,
            },
          },
        ],
      });
    }
    return Response.json({ success: false }, { status: 404 });
  }) as typeof fetch;

  const root: Root = createRoot(document.getElementById('root') as HTMLElement);
  try {
    await act(async () => {
      root.render(createElement(CatalogEditor));
    });
    const editButtons = [...document.querySelectorAll('button')].filter((button) =>
      button.textContent?.includes('Edit')
    );
    assert.equal(editButtons.length, 1);
    await act(async () => {
      editButtons[0]?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const heading = [...document.querySelectorAll('h2')].find((node) =>
      node.textContent?.includes('Edit Production Recipe (BOM)')
    );
    assert.ok(heading, 'edit heading');
    const nameField = [...document.querySelectorAll('input')].find(
      (input) => input.value === 'Tomato panzanella'
    );
    assert.ok(nameField, 'loaded recipe name for recipe-edit-42');
    assert.equal(document.body.textContent?.includes('Could not load this recipe'), false);
    assert.equal(document.body.textContent?.includes('Onion soup'), false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    restore();
  }
});
