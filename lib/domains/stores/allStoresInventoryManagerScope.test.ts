import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';

const stores: StoreSummary[] = [
  {
    id: 'store-a',
    slug: 'alpha',
    name: 'Alpha',
    timezone: 'America/Toronto',
    hasRetailFloor: true,
    canTransferOut: false,
    createdAt: new Date('2024-01-01'),
  },
  {
    id: 'store-b',
    slug: 'beta',
    name: 'Beta',
    timezone: 'America/Toronto',
    hasRetailFloor: true,
    canTransferOut: false,
    createdAt: new Date('2024-02-01'),
  },
];

test('resolveActiveStore: all-stores inventory manager uses a concrete cookie store', () => {
  assert.equal(
    resolveActiveStore({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-b'
  );
});

test('resolveActiveStore: all-stores inventory manager cookie all uses default', () => {
  assert.equal(
    resolveActiveStore({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      cookieStoreId: 'all',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: pinned inventory manager ignores cookie', () => {
  assert.equal(
    resolveActiveStore({
      role: 'INVENTORY_MANAGER',
      staffStoreId: 'store-a',
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: store manager with null staff store ignores cookie', () => {
  assert.equal(
    resolveActiveStore({
      role: 'STORE_MANAGER',
      staffStoreId: null,
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: one store stays on that store for all-stores inventory manager', () => {
  assert.equal(
    resolveActiveStore({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      cookieStoreId: 'store-a',
      paramStoreId: null,
      knownStores: [stores[0]!],
    }),
    'store-a'
  );
});

test('resolveOperationalStore: all-stores inventory manager uses concrete active store', () => {
  const scope = resolveOperationalStore({
    role: 'INVENTORY_MANAGER',
    staffStoreId: null,
    activeStoreId: 'store-b',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-b');
  assert.notEqual(scope.storeId, 'all');
});

test('resolveOperationalStore: all-stores inventory manager never returns all', () => {
  const scope = resolveOperationalStore({
    role: 'INVENTORY_MANAGER',
    staffStoreId: null,
    activeStoreId: 'all',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-a');
  assert.notEqual(scope.storeId, 'all');
});

test('resolveOperationalStore: pinned inventory manager ignores active store', () => {
  const scope = resolveOperationalStore({
    role: 'INVENTORY_MANAGER',
    staffStoreId: 'store-a',
    activeStoreId: 'store-b',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-a');
});

test('resolveOperationalStore: store manager with null staff store uses default', () => {
  const scope = resolveOperationalStore({
    role: 'STORE_MANAGER',
    staffStoreId: null,
    activeStoreId: 'store-b',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-a');
});

test('resolveOperationalStore: one store stays on that store', () => {
  const scope = resolveOperationalStore({
    role: 'INVENTORY_MANAGER',
    staffStoreId: null,
    activeStoreId: 'store-a',
    knownStores: [stores[0]!],
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-a');
  assert.equal(scope.multiStore, false);
});
