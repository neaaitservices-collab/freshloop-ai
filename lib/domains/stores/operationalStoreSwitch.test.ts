import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isOperationalStoreSwitchEligible,
  operationalStoreSwitcherFlags,
} from '@/lib/domains/stores/operationalStoreSwitch';

test('operational switcher bar shows only for all-stores inventory manager with 2+ stores', () => {
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 2,
    }).show,
    true
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 1,
    }).show,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).show,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'ADMIN',
      staffStoreId: null,
      storeCount: 2,
    }).show,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).show,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'RECEIVING_CLERK',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).show,
    false
  );
});

test('all-stores inventory toggle shows for inventory roles when 2+ stores exist', () => {
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).showAllStoresToggle,
    false
  );
  for (const role of ['ADMIN', 'INVENTORY_MANAGER'] as const) {
    assert.equal(
      operationalStoreSwitcherFlags({
        role,
        staffStoreId: role === 'INVENTORY_MANAGER' ? null : 'store-a',
        storeCount: 2,
      }).showAllStoresToggle,
      true,
      role
    );
    assert.equal(
      operationalStoreSwitcherFlags({
        role,
        staffStoreId: role === 'INVENTORY_MANAGER' ? null : 'store-a',
        storeCount: 1,
      }).showAllStoresToggle,
      false,
      `${role} pilot`
    );
  }
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'RECEIVING_CLERK',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).showAllStoresToggle,
    false
  );
});

test('canSwitchStore is admin or all-stores inventory manager', () => {
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'ADMIN',
      staffStoreId: null,
      storeCount: 2,
    }).canSwitchStore,
    true
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 2,
    }).canSwitchStore,
    true
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).canSwitchStore,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).canSwitchStore,
    false
  );
});

test('operational switch API eligibility is admin or all-stores inventory manager', () => {
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'ADMIN',
      staffStoreId: null,
      storeCount: 2,
    }),
    true
  );
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 2,
    }),
    true
  );
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 1,
    }),
    false
  );
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'INVENTORY_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }),
    false
  );
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }),
    false
  );
  assert.equal(
    isOperationalStoreSwitchEligible({
      role: 'RECEIVING_CLERK',
      staffStoreId: 'store-a',
      storeCount: 2,
    }),
    false
  );
});
