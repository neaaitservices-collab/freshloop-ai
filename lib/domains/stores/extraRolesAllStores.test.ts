import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import {
  isOperationalStoreSwitchEligible,
  operationalStoreSwitcherFlags,
} from '@/lib/domains/stores/operationalStoreSwitch';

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

test('extra INVENTORY_MANAGER with null store follows a concrete cookie store', () => {
  assert.equal(
    resolveActiveStore({
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      staffStoreId: null,
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-b'
  );
  const scope = resolveOperationalStore({
    role: 'FLOOR_STAFF',
    extraRoles: ['INVENTORY_MANAGER'],
    staffStoreId: null,
    activeStoreId: 'store-b',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-b');
  assert.notEqual(scope.storeId, 'all');
});

test('pinned extra inventory manager ignores the cookie', () => {
  assert.equal(
    resolveActiveStore({
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      staffStoreId: 'store-a',
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('one store stays unchanged for extra inventory manager', () => {
  assert.equal(
    resolveActiveStore({
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      staffStoreId: null,
      cookieStoreId: 'store-a',
      paramStoreId: null,
      knownStores: [stores[0]!],
    }),
    'store-a'
  );
});

test('extra roles never produce operational scope all', () => {
  const scope = resolveOperationalStore({
    role: 'FLOOR_STAFF',
    extraRoles: ['INVENTORY_MANAGER'],
    staffStoreId: null,
    activeStoreId: 'all',
    knownStores: stores,
    defaultStoreId: 'store-a',
  });
  assert.equal(scope.storeId, 'store-a');
  assert.notEqual(scope.storeId, 'all');
});

test('switcher flags treat extra INVENTORY_MANAGER like the primary all-stores rule', () => {
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      staffStoreId: null,
      storeCount: 2,
    }),
    true
  );
  const flags = operationalStoreSwitcherFlags({
    role: 'FLOOR_STAFF',
    extraRoles: ['INVENTORY_MANAGER'],
    staffStoreId: null,
    storeCount: 2,
  });
  assert.equal(flags.show, true);
  assert.equal(flags.canSwitchStore, true);
  assert.equal(flags.showAllStoresToggle, true);
});
