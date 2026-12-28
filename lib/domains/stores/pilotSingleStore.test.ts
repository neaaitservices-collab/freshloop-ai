import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';
import { resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';
import { loadOperationalStoreSwitcherForUser } from '@/lib/domains/stores/operationalStoreSwitch';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import {
  PILOT_1_STORE_ID,
  pilotInteractiveStoreId,
} from '@/lib/domains/stores/pilotSingleStore';
import {
  resolveStatsStoreScope,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';

const STORE_1 = PILOT_1_STORE_ID;
const STORE_2 = '3a970140-8ce7-4802-b9ba-0b26fdaa28cb';

const store1: StoreSummary = {
  id: STORE_1,
  slug: 'pilot-1',
  name: 'Store 1',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: false,
  createdAt: new Date('2024-01-01'),
};

const store2: StoreSummary = {
  id: STORE_2,
  slug: 'pilot-2',
  name: 'Store 2',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: false,
  createdAt: new Date('2024-02-01'),
};

const twoStores = [store1, store2] as const;

function sessionUser(role: RoleName): AuthSessionUser {
  return {
    id: `${role}-user`,
    role,
    name: role,
    email: `${role}@test`,
    position: 'Staff',
    hourlyRate: null,
    extraRoles: [],
  };
}

const priorMultiStore = process.env.FEATURE_MULTI_STORE;
const priorCookieBag = (
  globalThis as { __freshloopActiveStoreCookieTest?: string | null }
).__freshloopActiveStoreCookieTest;

afterEach(() => {
  if (priorMultiStore === undefined) {
    delete process.env.FEATURE_MULTI_STORE;
  } else {
    process.env.FEATURE_MULTI_STORE = priorMultiStore;
  }
  const bag = globalThis as { __freshloopActiveStoreCookieTest?: string | null };
  if (priorCookieBag === undefined) {
    delete bag.__freshloopActiveStoreCookieTest;
  } else {
    bag.__freshloopActiveStoreCookieTest = priorCookieBag;
  }
});

describe('pilotInteractiveStoreId', () => {
  test('returns Pilot store #1 when known', () => {
    assert.equal(
      pilotInteractiveStoreId(new Set([STORE_1, STORE_2]), STORE_1),
      STORE_1
    );
  });

  test('falls back when Pilot store #1 is not known', () => {
    assert.equal(pilotInteractiveStoreId(new Set([STORE_2]), STORE_2), STORE_2);
  });
});

describe('resolveActiveStore Pilot #1 mode', () => {
  const base = {
    knownStores: twoStores,
    multiStoreFeatureEnabled: false as const,
  };

  test('ADMIN with cookie Store #2 → Store #1', () => {
    assert.equal(
      resolveActiveStore({
        ...base,
        role: 'ADMIN',
        staffStoreId: null,
        cookieStoreId: STORE_2,
        paramStoreId: null,
      }),
      STORE_1
    );
  });

  test('central inventory manager with cookie Store #2 → Store #1', () => {
    assert.equal(
      resolveActiveStore({
        ...base,
        role: 'INVENTORY_MANAGER',
        staffStoreId: null,
        cookieStoreId: STORE_2,
        paramStoreId: null,
      }),
      STORE_1
    );
  });

  test('staff assigned to Store #2 stays on Store #2', () => {
    assert.equal(
      resolveActiveStore({
        ...base,
        role: 'STORE_MANAGER',
        staffStoreId: STORE_2,
        cookieStoreId: STORE_1,
        paramStoreId: null,
      }),
      STORE_2
    );
  });
});

describe('resolveOperationalStore Pilot #1 mode', () => {
  const base = {
    knownStores: twoStores,
    defaultStoreId: STORE_1,
    multiStoreFeatureEnabled: false as const,
  };

  test('ADMIN pins to Store #1; multiStore stays true', () => {
    const scope = resolveOperationalStore({
      ...base,
      role: 'ADMIN',
      staffStoreId: null,
      activeStoreId: STORE_2,
    });
    assert.equal(scope.storeId, STORE_1);
    assert.equal(scope.multiStore, true);
  });

  test('central inventory manager pins to Store #1', () => {
    const scope = resolveOperationalStore({
      ...base,
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      activeStoreId: STORE_2,
    });
    assert.equal(scope.storeId, STORE_1);
    assert.equal(scope.multiStore, true);
  });

  test('Store #2 staff stays on Store #2', () => {
    const scope = resolveOperationalStore({
      ...base,
      role: 'STORE_MANAGER',
      staffStoreId: STORE_2,
      activeStoreId: STORE_1,
    });
    assert.equal(scope.storeId, STORE_2);
  });
});

describe('resolveStatsStoreScope Pilot #1 mode', () => {
  const base = {
    knownStores: twoStores,
    defaultStoreId: STORE_1,
    multiStoreFeatureEnabled: false as const,
  };

  test('ADMIN cookie all → Store #1 scope', () => {
    const scope = resolveStatsStoreScope({
      ...base,
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: 'all',
    });
    assert.deepEqual(scope, {
      kind: 'store',
      storeId: STORE_1,
      isDefaultStore: true,
    } satisfies StatsStoreScope);
  });

  test('ADMIN cookie Store #2 → Store #1', () => {
    const scope = resolveStatsStoreScope({
      ...base,
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: STORE_2,
    });
    assert.equal(scope.kind, 'store');
    if (scope.kind === 'store') {
      assert.equal(scope.storeId, STORE_1);
    }
  });

  test('Store #2 staff → Store #2', () => {
    const scope = resolveStatsStoreScope({
      ...base,
      role: 'STORE_MANAGER',
      staffStoreId: STORE_2,
      cookieStoreId: 'all',
    });
    assert.equal(scope.kind, 'store');
    if (scope.kind === 'store') {
      assert.equal(scope.storeId, STORE_2);
      assert.equal(scope.isDefaultStore, false);
    }
  });
});

describe('multi-store enabled matches legacy behavior', () => {
  test('explicit true: ADMIN cookie Store #2', () => {
    assert.equal(
      resolveActiveStore({
        role: 'ADMIN',
        staffStoreId: null,
        cookieStoreId: STORE_2,
        paramStoreId: null,
        knownStores: twoStores,
        multiStoreFeatureEnabled: true,
      }),
      STORE_2
    );
  });

  test('omitted flag: ADMIN cookie all stats scope', () => {
    const scope = resolveStatsStoreScope({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: 'all',
      knownStores: twoStores,
      defaultStoreId: STORE_1,
    });
    assert.deepEqual(scope, { kind: 'all' });
  });

  test('omitted flag: central IM cookie Store #2', () => {
    assert.equal(
      resolveActiveStore({
        role: 'INVENTORY_MANAGER',
        staffStoreId: null,
        cookieStoreId: STORE_2,
        paramStoreId: null,
        knownStores: twoStores,
      }),
      STORE_2
    );
  });
});

describe('Store #1 missing from known stores', () => {
  const onlyStore2 = [store2];

  test('resolveActiveStore ADMIN falls back to default store', () => {
    assert.equal(
      resolveActiveStore({
        role: 'ADMIN',
        staffStoreId: null,
        cookieStoreId: STORE_2,
        paramStoreId: null,
        knownStores: onlyStore2,
        multiStoreFeatureEnabled: false,
      }),
      STORE_2
    );
  });
});

describe('loadOperationalStoreSwitcherForUser Pilot #1 mode', () => {
  test('ADMIN: hide switcher when FEATURE_MULTI_STORE is off', async () => {
    delete process.env.FEATURE_MULTI_STORE;
    const state = await loadOperationalStoreSwitcherForUser(sessionUser('ADMIN'));
    assert.equal(state.show, false);
    assert.equal(state.showAllStoresToggle, false);
  });

  test('central inventory manager: hide switcher when FEATURE_MULTI_STORE is off', async () => {
    delete process.env.FEATURE_MULTI_STORE;
    const state = await loadOperationalStoreSwitcherForUser(sessionUser('INVENTORY_MANAGER'));
    assert.equal(state.show, false);
    assert.equal(state.showAllStoresToggle, false);
  });
});