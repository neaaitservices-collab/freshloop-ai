import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoleProvider } from '@/components/auth/RoleProvider';
import { ProductionOutputTransferPanel } from '@/components/features/inventory/ProductionOutputTransferPanel';
import { RetailFloorTransferPanel } from '@/components/features/inventory/RetailFloorTransferPanel';
import { SubInventoryTransferList } from '@/components/features/inventory/SubInventoryTransferList';
import { countShortDatedFloorRows } from '@/lib/domains/inventory/floorShortDatedChip';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function level(partial: Partial<StockLevel> & Pick<StockLevel, 'productId'>): StockLevel {
  return {
    productId: partial.productId,
    name: partial.name ?? 'Item',
    barcode: null,
    supplier: 'Findlay',
    department: partial.department ?? 'GROCERY',
    category: partial.category ?? partial.department ?? 'GROCERY',
    productType: 'RETAIL',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 12,
    receivePackSize: 12,
    splitFactor: 1,
    unitCost: 2.8,
    onHand: partial.onHand ?? 4,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: partial.pullSensitivityDays ?? null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: partial.pullDays ?? 3,
    caseRetailPrice: null,
    retailPrice: 4.69,
    regularRetailPrice: 4.69,
    isMarkdown: false,
    daysRemaining: partial.daysRemaining ?? 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 7,
    productionQty: partial.productionQty,
  };
}

const SessionShell = RoleProvider as ComponentType<{ session: null; children?: ReactNode }>;

test('FloorTransferPage wires one retail panel, short-dated chip, and collapsible production', () => {
  const source = readFileSync('components/features/inventory/FloorTransferPage.tsx', 'utf8');
  assert.equal(source.includes('excludePriority'), false);
  assert.equal(source.includes('Short-Dated Action Queue'), false);
  assert.equal(source.includes('All floor items'), false);
  assert.equal((source.match(/<RetailFloorTransferPanel/g) ?? []).length, 1);
  assert.match(source, /showShortDatedChip/);
  assert.match(source, /<ProductionOutputTransferPanel[\s\S]*collapsible/);
});

test('RetailFloorTransferPanel short-dated chip renders only when enabled', () => {
  const noop = () => {};
  const levels = [
    level({ productId: 'a', name: 'Alpha', onHand: 2, daysRemaining: 2 }),
    level({ productId: 'b', name: 'Beta', onHand: 1, daysRemaining: 9 }),
  ];
  const withChip = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(RetailFloorTransferPanel, {
        levels,
        pullDays: 3,
        showShortDatedChip: true,
        onSuccess: noop,
        onError: noop,
      })
    )
  );
  assert.match(withChip, /Short-dated/);
  assert.match(withChip, /aria-pressed="false"/);

  const withoutChip = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(RetailFloorTransferPanel, {
        levels,
        pullDays: 3,
        onSuccess: noop,
        onError: noop,
      })
    )
  );
  assert.equal(withoutChip.includes('Short-dated'), false);
  assert.equal(withoutChip.includes('aria-pressed'), false);
});

test('countShortDatedFloorRows matches priority queue filter', () => {
  const storeDays = 3;
  const rows = [
    { daysRemaining: 3, pullSensitivityDays: null },
    { daysRemaining: 4, pullSensitivityDays: null },
    { daysRemaining: 3, pullSensitivityDays: 2 },
    { daysRemaining: null as unknown as number, pullSensitivityDays: null },
  ];
  assert.equal(countShortDatedFloorRows(rows, storeDays), 1);
  assert.equal(
    countShortDatedFloorRows([{ daysRemaining: 4, pullSensitivityDays: 4 }], storeDays),
    1
  );
});

test('retail floor default layout collapses departments on load', () => {
  const rows = [
    level({ productId: 'milk', name: 'Milk', department: 'DAIRY', onHand: 2 }),
    level({ productId: 'romaine', name: 'Romaine', department: 'PRODUCE', onHand: 1 }),
  ];
  const html = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferList, {
        rows,
        location: 'retail_floor',
        layoutVariant: 'default',
        emptyMessage: 'empty',
        onSuccess: () => {},
        onError: () => {},
      })
    )
  );
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.includes('Romaine'), false);
  assert.equal(html.includes('Milk'), false);
});

test('kitchen prep default layout keeps departments expanded', () => {
  const rows = [
    level({ productId: 'milk', name: 'Milk', department: 'DAIRY', onHand: 2, kitchenPrepQty: 2 }),
    level({ productId: 'romaine', name: 'Romaine', department: 'PRODUCE', onHand: 1, kitchenPrepQty: 1 }),
  ];
  const html = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferList, {
        rows,
        location: 'kitchen_prep',
        layoutVariant: 'default',
        emptyMessage: 'empty',
        onSuccess: () => {},
        onError: () => {},
      })
    )
  );
  assert.equal(html.includes('aria-expanded="false"'), false);
  assert.match(html, /Romaine/);
  assert.match(html, /Milk/);
});

test('retail floor action queue default layout keeps rows visible', () => {
  const rows = [level({ productId: 'short', name: 'Short Item', onHand: 2, daysRemaining: 1 })];
  const html = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferList, {
        rows,
        location: 'retail_floor',
        layoutVariant: 'default',
        actionQueue: true,
        emptyMessage: 'empty',
        onSuccess: () => {},
        onError: () => {},
      })
    )
  );
  assert.match(html, /Short Item/);
});

test('ProductionOutputTransferPanel collapsible hides list until expanded', () => {
  const noop = () => {};
  const levels = [
    level({
      productId: 'batch',
      name: 'Finished soup',
      onHand: 0,
      productionQty: 5,
    }),
  ];
  const collapsed = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(ProductionOutputTransferPanel, {
        levels,
        collapsible: true,
        onSuccess: noop,
        onError: noop,
      })
    )
  );
  assert.match(collapsed, /aria-expanded="false"/);
  assert.match(collapsed, /Production stock/);
  assert.match(collapsed, /1 SKUs/);
  assert.equal(collapsed.includes('Finished soup'), false);

  const open = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(ProductionOutputTransferPanel, {
        levels,
        onSuccess: noop,
        onError: noop,
      })
    )
  );
  assert.match(open, /Finished soup/);
});