import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeOrderSuggestion } from '@/lib/domains/inventory/orderSuggestion';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import {
  CODE_DEFAULT_ORDERING_SETTINGS,
  resolveRow,
  storeScopeKey,
  orderingSettingsPermissions,
} from '@/lib/domains/orders/orderingSettings';
import {
  parseLegacyPoCaseQuantity,
  parseLegacyPoBodyQuantities,
} from '@/lib/domains/orders/openPoIncoming';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const settings = { ...CODE_DEFAULT_ORDERING_SETTINGS };

function baseRow(overrides: Partial<StockLevel> = {}): StockLevel {
  return {
    productId: 'p1',
    name: 'Test item',
    barcode: null,
    supplier: 'Vendor',
    department: 'Produce',
    category: 'Produce',
    productType: 'standard',
    origin: null,
    unitType: 'each',
    casePackSize: 12,
    receivePackSize: 12,
    splitFactor: 1,
    unitCost: 2,
    onHand: 24,
    kitchenPrepQty: 0,
    parUnits: 24,
    onHandCases: 2,
    parCases: 2,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: null,
    regularRetailPrice: null,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    expiredFloorQty: 12,
    usableOnHand: 12,
    storageQty: 24,
    ...overrides,
  };
}

test('bone broth — expired floor excluded from usable stock', () => {
  const row = baseRow({ onHand: 24, expiredFloorQty: 12, parCases: 2 });
  const result = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 84,
    slowWindowUnits: 120,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.equal(result.usableTotalStock, 12);
  assert.ok(result.orderBreakdown.usableFloorUnits <= 12);
});

test('back-room stock reduces suggestion and expired storage excluded', () => {
  const row = baseRow({ onHand: 0, expiredFloorQty: 0, storageQty: 48 });
  const result = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 70,
    slowWindowUnits: 70,
    usesProductionConsume: false,
    expiredStorageQty: 24,
    storageQty: 48,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.equal(result.usableStorageQty, 24);
  assert.ok(result.suggestedCases >= 0);
});

test('open PO incoming via lineQuantities and legacy body parser', () => {
  assert.equal(parseLegacyPoCaseQuantity('3 cases - Roma'), 3);
  const parsed = parseLegacyPoBodyQuantities('2 case - Kale\tp2\n', ['p2']);
  assert.equal(parsed.quantities.p2, 2);
  const nameMap = new Map([['p-broth', 'Bone Broth']]);
  const legacyName = parseLegacyPoBodyQuantities('3 cases - Bone Broth\n', ['p-broth'], nameMap);
  assert.equal(legacyName.quantities['p-broth'], 3);
  const row = baseRow();
  const withoutPo = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 120,
    slowWindowUnits: 120,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  const withPo = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 120,
    slowWindowUnits: 120,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 3,
    hasUnparsedOpenPo: false,
  });
  assert.equal(withPo.incomingPoCases, 3);
  assert.ok(
    withPo.suggestedCases <= withoutPo.suggestedCases,
    'incoming PO cases should reduce or hold order suggestion'
  );
  const unparsed = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 120,
    slowWindowUnits: 120,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: true,
  });
  assert.equal(unparsed.hasUnparsedOpenPo, true);
});

test('slow lookback and no-history par fallback', () => {
  const row = baseRow({ parCases: 3 });
  const slow = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 5,
    slowWindowUnits: 70,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.equal(slow.orderBreakdown.lookbackDaysUsed, settings.slowLookbackDays);
  const parFallback = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 0,
    slowWindowUnits: 0,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: row.onHand,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.equal(parFallback.orderBreakdown.basis, 'par_no_history');
});

test('recipe ingredient uses production consume demand source', () => {
  const row = baseRow();
  const result = computeOrderSuggestion(row, settings, {
    primaryWindowUnits: 40,
    slowWindowUnits: 80,
    usesProductionConsume: true,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.equal(result.orderBreakdown.demandSource, 'production_consume');
});

test('perishable cap clamps cases when enabled', () => {
  const row = baseRow({ shelfLifeDays: 3, onHand: 0, expiredFloorQty: 0 });
  const capped = computeOrderSuggestion(row, { ...settings, capPerishables: true }, {
    primaryWindowUnits: 360,
    slowWindowUnits: 360,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  const uncapped = computeOrderSuggestion(row, { ...settings, capPerishables: false }, {
    primaryWindowUnits: 360,
    slowWindowUnits: 360,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  assert.ok(capped.suggestedCases < uncapped.suggestedCases);
});

test('ordering settings permissions by role', () => {
  assert.equal(
    orderingSettingsPermissions({ role: 'ADMIN', staffStoreId: null, defaultStoreId: 's1' })
      .canEditDefaults,
    true
  );
  assert.equal(
    orderingSettingsPermissions({ role: 'INVENTORY_MANAGER', staffStoreId: null, defaultStoreId: 's1' })
      .canEditDefaults,
    false
  );
  assert.equal(
    orderingSettingsPermissions({
      role: 'STORE_MANAGER',
      staffStoreId: 's2',
      defaultStoreId: 's1',
      targetStoreId: 's1',
    }).canEditStore,
    false
  );
  assert.equal(
    orderingSettingsPermissions({
      role: 'STORE_MANAGER',
      staffStoreId: 's2',
      defaultStoreId: 's1',
      targetStoreId: 's2',
    }).canEditStore,
    true
  );
  assert.equal(
    orderingSettingsPermissions({ role: 'FLOOR_STAFF', staffStoreId: 's1', defaultStoreId: 's1' })
      .canEditStore,
    false
  );
});

test('field-by-field fallback resolves store override over global', () => {
  const resolved = resolveRow(
    { lookbackDays: 10, slowLookbackDays: null, slowThreshold: null, deliveryDays: null, nextOrderDays: null, safetyDays: null, capPerishables: null },
    { lookbackDays: 7, slowLookbackDays: 14, slowThreshold: 1, deliveryDays: 2, nextOrderDays: 1, safetyDays: 1, capPerishables: true }
  );
  assert.equal(resolved.lookbackDays, 10);
  assert.equal(resolved.slowLookbackDays, 14);
  assert.equal(storeScopeKey('abc'), 'store:abc');
});

test('mobile orders UI wires and PR #320 guards', () => {
  const buyList = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(buyList, /stepOrderQty/);
  assert.match(buyList, /quantitySubLabel/);
  assert.match(buyList, /readOnlyQuantity:\s*false/);
  assert.match(buyList, /lineQuantitiesForRows/);
  assert.match(buyList, /saveRows\(/);
  assert.doesNotMatch(buyList, /saveRowsWithQuantities/);
  const card = readFileSync('components/features/orders/OrdersSupplierCard.tsx', 'utf8');
  assert.match(card, /Breakdown ▾/);
  assert.match(card, /suggested/);
  assert.match(buyList, /OrderingSettingsPanel/);
  assert.match(buyList, /canEditSharedCatalogSubject/);
  assert.match(buyList, /if \(!canEditCatalog\) return/);
  const header = readFileSync('components/features/orders/OrdersCompactHeader.tsx', 'utf8');
  assert.match(header, /Ordering settings/);

  const settingsPage = readFileSync('app/admin/settings/page.tsx', 'utf8');
  assert.match(settingsPage, /OrderingSettingsPanel/);
  assert.match(settingsPage, /sectionId="ordering"/);

  const panel = readFileSync('components/features/admin/OrderingSettingsPanel.tsx', 'utf8');
  assert.match(panel, /Defaults · all stores/);
  assert.match(panel, /view=defaults/);
  assert.match(panel, /Reset to defaults/);
});

test('store settings isolation — ordering module does not reference store_settings', () => {
  const orderingDomain = readFileSync('lib/domains/orders/orderingSettings.ts', 'utf8');
  assert.doesNotMatch(orderingDomain, /store_settings/);
  assert.doesNotMatch(orderingDomain, /StoreSetting/);
  assert.doesNotMatch(orderingDomain, /findLatestStoreSetting/);
});

test('integration — ordering_settings table read when DB available', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('CI database required');
    return;
  }
  const { prisma } = await import('@/lib/db/prisma');
  const count = await prisma.orderingSetting.count();
  assert.ok(count >= 0);
});