import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoleProvider } from '@/components/auth/RoleProvider';
import {
  FloorWasteConfirm,
  SubInventoryTransferBar,
  clampTransferQty,
  floorWasteConfirmDetails,
  maxTransferQty,
  parseTransferQty,
  positiveTransferQty,
  requestFloorWasteAction,
  transferStepForUnit,
} from '@/components/features/inventory/SubInventoryTransferBar';
import {
  SubInventoryTransferList,
  suggestedPullQty,
} from '@/components/features/inventory/SubInventoryTransferList';
import type { SubInventoryTransferRow } from '@/lib/domains/inventory/inventoryMoveClient';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function level(partial: Partial<StockLevel> & Pick<StockLevel, 'productId'>): StockLevel {
  return {
    productId: partial.productId,
    name: partial.name ?? 'FARFALLE PASTA',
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
    unitCost: partial.unitCost ?? 2.8,
    onHand: partial.onHand ?? 0,
    kitchenPrepQty: partial.kitchenPrepQty ?? 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: partial.low ?? false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: partial.pullDays ?? 3,
    caseRetailPrice: null,
    retailPrice: 4.69,
    regularRetailPrice: 4.69,
    isMarkdown: partial.isMarkdown ?? false,
    daysRemaining: partial.daysRemaining ?? 5,
    shelfLifeLabel: partial.shelfLifeLabel ?? '5d',
    shelfLifeMuted: partial.shelfLifeMuted ?? false,
    shelfInPullWindow: partial.shelfInPullWindow ?? false,
    shelfLifeDays: partial.shelfLifeDays ?? 7,
  };
}

const pasta: SubInventoryTransferRow = {
  productId: 'pasta',
  name: 'FARFALLE PASTA',
  unitType: 'UNIT',
  onHand: 16,
  kitchenPrepQty: 0,
  unitCost: 2.8,
};

test('transfer qty defaults to 1 when the row is short-dated, low, or marked down', () => {
  for (const row of [
    level({ productId: 'short', onHand: 16, daysRemaining: 0, pullDays: 3 }),
    level({ productId: 'low', onHand: 16, low: true, daysRemaining: 9 }),
    level({ productId: 'mark', onHand: 16, isMarkdown: true, daysRemaining: 9 }),
    level({ productId: 'steady', onHand: 16, daysRemaining: 9 }),
  ]) {
    assert.equal(suggestedPullQty(row), 1, row.productId);
  }
  assert.equal(suggestedPullQty(level({ productId: 'empty', onHand: 0 })), 0);
  assert.equal(suggestedPullQty(level({ productId: 'partial', onHand: 0.4 })), 0.4);
});

test('romaine with a partial unit keeps a quantity the floor transfer can post', () => {
  const step = transferStepForUnit('UNIT');
  assert.equal(step, 1);
  assert.equal(clampTransferQty(0.4, 0.4, step), 0.4);
  assert.equal(clampTransferQty(0.6, 0.6, step), 0.6);
  assert.ok(clampTransferQty(0.6, 0.6, step) <= 0.6);
  const posted = positiveTransferQty(clampTransferQty(0.4, 0.4, step));
  assert.equal(posted, 0.4);
  assert.equal(requestFloorWasteAction(posted, false).type, 'confirm');
  assert.equal(clampTransferQty(0.4, 0.4, transferStepForUnit('EACH')), 0.4);
  assert.equal(clampTransferQty(0.4, 2.4, transferStepForUnit('LBS')), 0.4);
});

test('a pound balance is not rounded above the 4-decimal ledger on-hand', () => {
  const step = transferStepForUnit('LBS');
  assert.equal(step, 0.25);
  const full = clampTransferQty(2.678, 2.678, step);
  assert.ok(full <= 2.678);
  assert.equal(full, 2.678);
  assert.equal(maxTransferQty(2.678), 2.678);
  const stepped = clampTransferQty(2.5 + step, 2.678, step);
  assert.ok(stepped <= 2.678);
  const partial = clampTransferQty(0.456, 0.456, step);
  assert.ok(partial <= 0.456);
  assert.equal(partial, 0.456);
  assert.equal(clampTransferQty(0.456, 0.456, transferStepForUnit('KG')), 0.456);
  assert.equal(clampTransferQty(0.456, 0.456, transferStepForUnit('L')), 0.456);
});

test('a blank transfer qty is undefined and never 0', () => {
  for (const raw of ['', ' ', '0', '0.0', 'abc', '-1']) {
    const parsed = parseTransferQty(raw, 16, 1);
    assert.equal(parsed, undefined, raw);
    assert.notEqual(parsed, 0);
  }
  assert.equal(parseTransferQty('1', 16, 1), 1);
  assert.equal(parseTransferQty('1,5', 16, 0.25), 1.5);
  assert.equal(parseTransferQty('16', 16, 1), 16);
});

test('floor waste asks for confirmation and does not post', () => {
  assert.deepEqual(requestFloorWasteAction(1, false), { type: 'confirm', quantity: 1 });
  assert.deepEqual(requestFloorWasteAction(undefined, false), { type: 'blocked' });
  assert.deepEqual(requestFloorWasteAction(0, false), { type: 'blocked' });
  assert.deepEqual(requestFloorWasteAction(1, true), { type: 'blocked' });

  const known = floorWasteConfirmDetails({
    name: 'FARFALLE PASTA',
    quantity: 1,
    unit: 'units',
    unitCost: 2.8,
  });
  assert.equal(known.item, 'FARFALLE PASTA');
  assert.equal(known.quantityLabel, '1 units');
  assert.equal(known.location, 'Floor');
  assert.equal(known.costLabel, '$2.80');
  assert.equal(
    floorWasteConfirmDetails({ name: 'FARFALLE PASTA', quantity: 1, unit: 'units', unitCost: 0 })
      .costLabel,
    'Cost unknown'
  );
  assert.equal(
    floorWasteConfirmDetails({ name: 'FARFALLE PASTA', quantity: 1, unit: 'units' }).costLabel,
    'Cost unknown'
  );

  const html = renderToStaticMarkup(
    createElement(FloorWasteConfirm, {
      item: known.item,
      quantityLabel: known.quantityLabel,
      location: known.location,
      costLabel: known.costLabel,
      onCancel: () => {},
      onConfirm: () => {},
    })
  );
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /FARFALLE PASTA/);
  assert.match(html, /1 units/);
  assert.match(html, />Floor</);
  assert.match(html, /\$2\.80/);
  assert.match(html, />Cancel</);
  assert.match(html, />Confirm waste</);
  assert.equal(/\bkitchen\b/i.test(html), false);

  const noCost = renderToStaticMarkup(
    createElement(FloorWasteConfirm, {
      item: 'FARFALLE PASTA',
      quantityLabel: '1 units',
      location: 'Floor',
      costLabel: 'Cost unknown',
      onCancel: () => {},
      onConfirm: () => {},
    })
  );
  assert.match(noCost, /Cost unknown/);
  assert.equal(noCost.includes('$0.00'), false);
});

test('the transfer bar starts at 1, keeps All, and hides waste confirm until requested', () => {
  const row = level({
    productId: 'pasta',
    onHand: 16,
    low: true,
    isMarkdown: true,
    daysRemaining: 0,
  });
  const SessionShell = RoleProvider as ComponentType<{ session: null; children?: ReactNode }>;
  const html = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferBar, {
        row: pasta,
        variant: 'floor',
        defaultQty: suggestedPullQty(row),
      })
    )
  );
  assert.match(html, /value="1"/);
  assert.equal(html.includes('value="16"'), false);
  assert.match(html, />All</);
  assert.match(html, /Floor waste/);
  assert.match(html, /To production/);
  assert.equal(html.includes('Record sale'), false);
  assert.equal(html.includes('Confirm waste'), false);
  assert.equal(/\bkitchen\b/i.test(html), false);

  const source = readFileSync(
    'components/features/inventory/SubInventoryTransferBar.tsx',
    'utf8'
  );
  assert.equal((source.match(/onClick=\{requestFloorWaste\}/g) ?? []).length, 2);
  assert.equal((source.match(/run\('waste'/g) ?? []).length, 1);
  assert.match(source, /postMove\('rescue'/);
  assert.equal(source.includes("postMove('sale'"), false);
  assert.equal(source.includes("postMove('production_sale'"), false);
  assert.equal(source.includes('Record sale'), false);
  assert.equal(source.includes('Record POS sale'), false);
  assert.match(source, /postMove\('kitchen_waste'/);
  assert.match(source, /runInFlight/);
  assert.match(source, /Cost unknown/);
  assert.match(source, /onChange\(maxTransferQty\(max\)\)/);
  const list = readFileSync(
    'components/features/inventory/SubInventoryTransferList.tsx',
    'utf8'
  );
  assert.match(list, /suggestedPullQty\(row\)/);
  assert.equal(list.includes('return row.onHand'), false);
});

test('floor and prep lists section romaine by department and keep blank rows in other', () => {
  const SessionShell = RoleProvider as ComponentType<{ session: null; children?: ReactNode }>;
  const rows = [
    level({ productId: 'milk', name: 'Milk', department: 'DAIRY', onHand: 2, kitchenPrepQty: 2 }),
    level({ productId: 'romaine', name: 'Romaine', department: 'PRODUCE', onHand: 0.4, kitchenPrepQty: 0.4 }),
    level({ productId: 'loose', name: 'Loose', department: '', onHand: 1, kitchenPrepQty: 1 }),
  ];
  for (const location of ['retail_floor', 'kitchen_prep'] as const) {
    const html = renderToStaticMarkup(
      createElement(
        SessionShell,
        { session: null },
        createElement(SubInventoryTransferList, {
          rows,
          location,
          layoutVariant: 'operations',
          emptyMessage: 'empty',
          onSuccess: () => {},
          onError: () => {},
        })
      )
    );
    assert.match(html, /data-department-section="PRODUCE"/);
    assert.match(html, /data-department-section="DAIRY"/);
    assert.match(html, /data-department-section="OTHER"/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, />Produce</);
    assert.match(html, /\(1 item\)/);
    assert.match(html, />Other</);
    assert.equal(html.includes('Romaine'), false, location);
    assert.equal(html.includes('Milk'), false, location);
  }

  const production = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferList, {
        rows,
        location: 'production_output',
        layoutVariant: 'operations',
        emptyMessage: 'empty',
        onSuccess: () => {},
        onError: () => {},
      })
    )
  );
  assert.equal(production.includes('data-department-section'), false);
  assert.match(production, /Tap to transfer/);
});

test('retail floor operations layout has no manual Record sale', () => {
  const SessionShell = RoleProvider as ComponentType<{ session: null; children?: ReactNode }>;
  const html = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferBar, {
        row: pasta,
        variant: 'floor',
        layoutVariant: 'operations',
        defaultQty: 1,
      })
    )
  );
  assert.match(html, /To production/);
  assert.match(html, /Floor waste/);
  assert.equal(html.includes('Record sale'), false);
});

test('production stock layouts have no manual sale button', () => {
  const SessionShell = RoleProvider as ComponentType<{ session: null; children?: ReactNode }>;
  for (const layoutVariant of ['operations', 'default'] as const) {
    const html = renderToStaticMarkup(
      createElement(
        SessionShell,
        { session: null },
        createElement(SubInventoryTransferBar, {
          row: { ...pasta, onHand: 0, productionQty: 5 },
          variant: 'production',
          layoutVariant,
        })
      )
    );
    assert.match(html, /Move to floor/);
    assert.match(html, /Log waste/);
    assert.equal(html.includes('Record POS sale'), false);
    assert.equal(html.includes('Record sale'), false);
  }
  const both = renderToStaticMarkup(
    createElement(
      SessionShell,
      { session: null },
      createElement(SubInventoryTransferBar, {
        row: { ...pasta, productionQty: 5, kitchenPrepQty: 2 },
        variant: 'both',
        layoutVariant: 'operations',
      })
    )
  );
  assert.match(both, /To production/);
  assert.match(both, /Floor waste/);
  assert.match(both, /Move to floor/);
  assert.match(both, /Production waste/);
  assert.equal(both.includes('Record POS sale'), false);
  assert.equal(both.includes('Record sale'), false);
});

test('no UI file renders a manual sale button or copy', () => {
  const forbidden = [
    'Record sale',
    'Record POS sale',
    "postMove('sale'",
    "postMove('production_sale'",
    'record direct POS sale',
    'record waste & sales',
  ];
  for (const dir of ['components', 'app']) {
    for (const file of readdirSync(dir, { recursive: true })) {
      if (typeof file !== 'string' || !file.endsWith('.tsx')) continue;
      const full = path.join(dir, file);
      const text = readFileSync(full, 'utf8');
      for (const needle of forbidden) {
        assert.equal(text.includes(needle), false, `${full} must not include ${needle}`);
      }
    }
  }
  assert.match(
    readFileSync('components/features/inventory/ProductionOutputTransferPanel.tsx', 'utf8'),
    /Finished recipe output — move to retail floor or log waste\./
  );
  assert.match(
    readFileSync('components/features/inventory/InventoryMasterDetail.tsx', 'utf8'),
    /Move stock between floor, prep, and production or record waste/
  );
});
