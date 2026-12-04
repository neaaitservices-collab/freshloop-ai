import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyPresetMarginToUnitPrice,
  displayedCustomFloorAfterRefresh,
  formatUnitPriceFromCase,
  grossMarginPercent,
  parseCatalogPriceInput,
} from '@/lib/domains/receiving/catalogItemPricing';
import { replaceCatalogLevel } from '@/lib/domains/inventory/inventoryCatalog';

test('parseCatalogPriceInput rejects invalid and empty', () => {
  assert.equal(parseCatalogPriceInput(''), null);
  assert.equal(parseCatalogPriceInput('abc'), null);
  assert.equal(parseCatalogPriceInput('3.5'), 3.5);
});

test('preset 40%: unit = cost / 0.60 only', () => {
  const unitPrice = applyPresetMarginToUnitPrice({ mode: '40', unitCost: 2.1 });
  assert.equal(unitPrice, '3.50');
  assert.equal(grossMarginPercent(3.5, 2.1), 40);
});

test('unit from case: case ÷ sellable (pack ÷ split)', () => {
  assert.equal(formatUnitPriceFromCase(35, 40, 4), '3.50');
  assert.equal(formatUnitPriceFromCase(3.5, 1, 1), '3.50');
});

test('custom floor stays on the typed price when the catalog row refreshes', () => {
  assert.equal(
    displayedCustomFloorAfterRefresh({
      userEditedCustom: true,
      typedFloor: '9.99',
      caseDerivedFloor: '5.97',
    }),
    '9.99'
  );
  assert.equal(
    displayedCustomFloorAfterRefresh({
      userEditedCustom: false,
      typedFloor: '9.99',
      caseDerivedFloor: '5.97',
    }),
    '5.97'
  );
});

test('saving a custom price replaces the inventory list row immediately', () => {
  const rows = [
    { productId: 'clementines', retailPrice: 5.97 },
    { productId: 'other', retailPrice: 2 },
  ];
  const next = replaceCatalogLevel(rows, { productId: 'clementines', retailPrice: 9.99 });
  assert.equal(next[0]?.retailPrice, 9.99);
  assert.equal(next[1]?.retailPrice, 2);
  assert.equal(rows[0]?.retailPrice, 5.97);
});

test('item settings and the catalog list apply a custom price without waiting for reload', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  const modal = read('components/features/inventory/ItemSettingsModal.tsx');
  const workspace = read('components/features/inventory/AdminInventoryWorkspace.tsx');
  const grid = read('components/features/inventory/InventoryDataGrid.tsx');
  assert.match(modal, /displayedCustomFloorAfterRefresh/);
  assert.match(modal, /customFloorEditedRef/);
  const customEffect = modal.slice(modal.indexOf('displayedCustomFloorAfterRefresh({'));
  const effectDeps = customEffect.slice(customEffect.indexOf('}, ['), customEffect.indexOf(']);'));
  assert.equal(effectDeps.includes('row'), false);
  const saveCase = workspace.slice(
    workspace.indexOf('onSaveCase={async'),
    workspace.indexOf('onUpdatePhysicalCount')
  );
  assert.match(saveCase, /replaceCatalogLevel|patchLevel/);
  assert.match(saveCase, /router\.refresh\(\)/);
  assert.match(saveCase, /retailPrice: payload\.retailPrice/);
  assert.match(grid, /formatCurrency\(row\.retailPrice\)/);
});
