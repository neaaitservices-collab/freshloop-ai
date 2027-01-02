import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EMPTY_INVENTORY_FILTERS,
  type InventoryFilters,
} from '@/lib/domains/inventory/inventoryCatalog';
import {
  bundleCatalogCards,
  bundleCatalogGroupHidden,
  bundleMatchesSearch,
  formatBundlePartsSummary,
  rollUpBundlePartsCost,
  toBundleCatalogCard,
  type BundleCatalogPayload,
} from '@/lib/domains/bundles/bundleCatalogView';
import { rollUpBundlePartsCost as rollUpFromRecipes } from '@/lib/domains/bundles/bundleRecipes';

function payload(overrides: Partial<BundleCatalogPayload> = {}): BundleCatalogPayload {
  return {
    id: 'bundle-salad',
    name: 'Salad kit',
    bundleSku: 'SALAD-KIT',
    bundlePrice: 6.99,
    isActive: true,
    componentCount: 3,
    linkedSquareMatchCount: 1,
    costTotal: 2.4,
    costIncomplete: false,
    components: [
      { productId: 'romaine', name: 'Romaine lettuce', quantity: 1, unitType: 'UNIT', unitCost: 1.1 },
      { productId: 'tomato', name: 'Roma tomatoes', quantity: 2, unitType: 'UNIT', unitCost: 0.45 },
      { productId: 'cuke', name: 'English cucumber', quantity: 1, unitType: 'UNIT', unitCost: 0.4 },
    ],
    ...overrides,
  };
}

function filters(partial: Partial<InventoryFilters> = {}): InventoryFilters {
  return { ...EMPTY_INVENTORY_FILTERS, ...partial };
}

test('FreshLoop bundle parts summary lists count, names, and quantities', () => {
  assert.equal(
    formatBundlePartsSummary(payload().components, 3),
    '3 parts · Romaine lettuce ×1, Roma tomatoes ×2, English cucumber ×1'
  );
  assert.equal(formatBundlePartsSummary([{ name: 'Romaine lettuce', quantity: 1 }], 1), '1 part · Romaine lettuce ×1');
});

test('FreshLoop bundle parts summary truncates long component lists', () => {
  const components = [
    { name: 'Romaine lettuce', quantity: 1 },
    { name: 'Roma tomatoes', quantity: 2 },
    { name: 'English cucumber', quantity: 1 },
    { name: 'Red onion', quantity: 1 },
  ];
  assert.equal(
    formatBundlePartsSummary(components, 4),
    '4 parts · Romaine lettuce ×1, Roma tomatoes ×2, English cucumber ×1, +1 more'
  );
});

test('FreshLoop bundle card uses the parts cost roll-up, price, and margin', () => {
  const rolled = rollUpBundlePartsCost(payload().components);
  assert.deepEqual(rolled, { costTotal: 2.4, costIncomplete: false });
  assert.deepEqual(rollUpFromRecipes(payload().components), rolled);
  const card = toBundleCatalogCard(payload());
  assert.equal(card.costIncomplete, false);
  assert.equal(card.costTotal, 2.4);
  assert.equal(card.bundlePrice, 6.99);
  assert.ok(card.marginPct != null);
  assert.equal(Number(card.marginPct.toFixed(1)), Number((((6.99 - 2.4) / 6.99) * 100).toFixed(1)));
});

test('FreshLoop bundle card shows Cost incomplete when a part has no cost', () => {
  const card = toBundleCatalogCard(
    payload({
      costTotal: null,
      costIncomplete: true,
      components: [
        { productId: 'romaine', name: 'Romaine lettuce', quantity: 1, unitType: 'UNIT', unitCost: 1.1 },
        { productId: 'tomato', name: 'Roma tomatoes', quantity: 2, unitType: 'UNIT', unitCost: null },
      ],
      componentCount: 2,
    })
  );
  assert.equal(card.costIncomplete, true);
  assert.equal(card.costTotal, null);
  assert.equal(card.marginPct, null);
});

test('FreshLoop bundle card marks Square linked and not linked', () => {
  assert.equal(toBundleCatalogCard(payload({ linkedSquareMatchCount: 2 })).squareChip, 'Square · Linked');
  assert.equal(toBundleCatalogCard(payload({ linkedSquareMatchCount: 2 })).linked, true);
  assert.equal(toBundleCatalogCard(payload({ linkedSquareMatchCount: 0 })).squareChip, 'Square · Not linked');
  assert.equal(toBundleCatalogCard(payload({ linkedSquareMatchCount: 0 })).linked, false);
});

test('FreshLoop inactive bundles sort last in the catalog group', () => {
  const cards = bundleCatalogCards(
    [
      payload({ id: 'inactive', name: 'Alpha kit', isActive: false, bundleSku: 'ALPHA' }),
      payload({ id: 'active-b', name: 'Beta kit', isActive: true, bundleSku: 'BETA' }),
      payload({ id: 'active-a', name: 'Salad kit', isActive: true }),
    ],
    filters()
  );
  assert.deepEqual(
    cards.map((card) => card.id),
    ['active-b', 'active-a', 'inactive']
  );
});

test('FreshLoop Inventory search matches bundle name and SKU', () => {
  const salad = payload();
  assert.equal(bundleMatchesSearch(salad, 'salad'), true);
  assert.equal(bundleMatchesSearch(salad, 'SALAD-KIT'), true);
  assert.equal(bundleMatchesSearch(salad, 'kit'), true);
  assert.equal(bundleMatchesSearch(salad, 'romaine'), false);
  const cards = bundleCatalogCards(
    [salad, payload({ id: 'soup', name: 'Soup kit', bundleSku: 'SOUP-KIT' })],
    filters({ query: 'soup-kit' })
  );
  assert.deepEqual(
    cards.map((card) => card.id),
    ['soup']
  );
});

test('FreshLoop department, supplier, and stock filters hide the Bundles group', () => {
  assert.equal(bundleCatalogGroupHidden(filters()), false);
  assert.equal(bundleCatalogGroupHidden(filters({ department: 'PRODUCE' })), true);
  assert.equal(bundleCatalogGroupHidden(filters({ supplier: 'Local Farm' })), true);
  assert.equal(bundleCatalogGroupHidden(filters(), true), true);
  assert.equal(bundleCatalogCards([payload()], filters({ department: 'PRODUCE' })).length, 0);
  assert.equal(bundleCatalogCards([payload()], filters({ supplier: 'Local Farm' })).length, 0);
  assert.equal(bundleCatalogCards([payload()], filters(), true).length, 0);
  assert.equal(bundleCatalogCards([payload()], filters({ query: 'salad' })).length, 1);
});

test('FreshLoop Inventory workspace shows Add and Bundles only for ADMIN', () => {
  const workspace = readFileSync('components/features/inventory/AdminInventoryWorkspace.tsx', 'utf8');
  assert.match(workspace, /isAdmin \? \(/);
  assert.match(workspace, /AddCatalogItemMenu/);
  assert.match(workspace, /BundleCatalogGroup/);
  assert.match(workspace, /BundleRecipeEditorModal/);
  const menu = readFileSync('components/features/inventory/AddCatalogItemMenu.tsx', 'utf8');
  assert.match(menu, /router\.push\('\/receive'\)/);
  assert.match(menu, /Added when you receive it on Receive/);
  assert.match(menu, /Sold as one item, built from catalog parts/);
  const card = readFileSync('components/features/inventory/BundleCatalogCard.tsx', 'utf8');
  assert.match(card, /BUNDLE/);
  assert.match(card, /Made to sell · parts come from stock/);
  assert.match(card, /Cost incomplete/);
  const group = readFileSync('components/features/inventory/BundleCatalogGroup.tsx', 'utf8');
  assert.match(group, /Bundles/);
});
