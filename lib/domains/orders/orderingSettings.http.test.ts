import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, PATCH } from '@/app/api/orders/settings/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { storeScopeKey } from '@/lib/domains/orders/orderingSettings';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { getStoreSettingsForStore } from '@/lib/domains/stores/storeSettingsForStore';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { ROLES, type RoleName } from '@/lib/utils/roles';

const MANAGER_ROLES: RoleName[] = ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'];

function sessionUser(id: string, role: RoleName): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@ordering-settings.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

const PATCH_FIELDS = {
  lookbackDays: 8,
  slowLookbackDays: 15,
  slowThreshold: 1,
  deliveryDays: 2,
  nextOrderDays: 1,
  safetyDays: 1,
  capPerishables: true,
};

function defaultsPatch(overrides: Record<string, unknown> = {}) {
  return { scope: 'defaults', ...PATCH_FIELDS, ...overrides };
}

function storePatch(targetStoreId: string, overrides: Record<string, unknown> = {}) {
  return { scope: 'store', targetStoreId, ...PATCH_FIELDS, ...overrides };
}

test('non-manager roles receive 403 on ordering settings GET', async () => {
  try {
    for (const role of ROLES) {
      setManagerStaffTestAuth(async () => sessionUser(`get-${role}`, role));
      const res = await GET(new NextRequest('http://localhost/api/orders/settings?view=defaults'));
      if (MANAGER_ROLES.includes(role)) {
        assert.notEqual(res.status, 403, `manager role ${role} should not be forbidden on defaults view`);
      } else {
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    }
  } finally {
    setManagerStaffTestAuth(null);
  }
});

test('ordering settings PATCH enforces role and store_settings isolation', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `ord-http-${Date.now()}`;
  const extraUserIds: string[] = [];
  const createdOrderingScopeKeys: string[] = [];

  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (createdOrderingScopeKeys.length) {
      await prisma.orderingSetting.deleteMany({
        where: { scopeKey: { in: createdOrderingScopeKeys } },
      });
    }
    if (extraUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
  });

  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  assert.ok(stores.length >= 1, 'need at least one store');
  const store1 = stores[0]!;
  const store2 = stores[1] ?? store1;

  async function createDbUser(role: RoleName, storeId: string | null) {
    const user = await prisma.user.create({
      data: {
        name: `${role} ${tag}`,
        email: `${role.toLowerCase()}-${tag}-${randomUUID().slice(0, 6)}@ordering-settings.test`,
        position: role,
        role,
        storeId,
      },
    });
    extraUserIds.push(user.id);
    return user.id;
  }

  const adminId = await createDbUser('ADMIN', null);
  const imId = await createDbUser('INVENTORY_MANAGER', null);
  const sm1Id = await createDbUser('STORE_MANAGER', store1.id);
  const sm2Id = stores.length >= 2 ? await createDbUser('STORE_MANAGER', store2.id) : sm1Id;

  async function snapshotStoreSettings() {
    const count = await prisma.storeSetting.count();
    const latest = await findLatestStoreSetting();
    const forStore1 = await getStoreSettingsForStore(store1.id);
    const forStore2 = await getStoreSettingsForStore(store2.id);
    return { count, latest, forStore1, forStore2 };
  }

  const before = await snapshotStoreSettings();
  const storeSettingsCountBefore = before.count;

  setManagerStaffTestAuth(async () => sessionUser(adminId, 'ADMIN'));
  const patchDefaults = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(defaultsPatch({ lookbackDays: 9 })),
    })
  );
  assert.equal(patchDefaults.status, 200);
  createdOrderingScopeKeys.push('GLOBAL');

  setManagerStaffTestAuth(async () => sessionUser(imId, 'INVENTORY_MANAGER'));
  const imDefaults = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(defaultsPatch({ lookbackDays: 10 })),
    })
  );
  assert.equal(imDefaults.status, 403);

  setManagerStaffTestAuth(async () => sessionUser(imId, 'INVENTORY_MANAGER'));
  const imStore = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(storePatch(store2.id, { lookbackDays: 11 })),
    })
  );
  assert.equal(imStore.status, 200);
  createdOrderingScopeKeys.push(storeScopeKey(store2.id));

  setManagerStaffTestAuth(async () => sessionUser(sm1Id, 'STORE_MANAGER'));
  const smOwn = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(storePatch(store1.id, { lookbackDays: 12 })),
    })
  );
  assert.equal(smOwn.status, 200);
  createdOrderingScopeKeys.push(storeScopeKey(store1.id));

  setManagerStaffTestAuth(async () => sessionUser(sm1Id, 'STORE_MANAGER'));
  const smOther =
    store1.id !== store2.id
      ? await PATCH(
          new NextRequest('http://localhost/api/orders/settings', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(storePatch(store2.id, { lookbackDays: 13 })),
          })
        )
      : null;
  if (smOther) assert.equal(smOther.status, 403);

  setManagerStaffTestAuth(async () => sessionUser(sm1Id, 'STORE_MANAGER'));
  const smDefaults = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(defaultsPatch({ lookbackDays: 14 })),
    })
  );
  assert.equal(smDefaults.status, 403);

  setManagerStaffTestAuth(async () => sessionUser(adminId, 'ADMIN'));
  const resetStore2 = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'store', targetStoreId: store2.id, reset: true }),
    })
  );
  assert.equal(resetStore2.status, 200);

  const resetAgain = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'store', targetStoreId: store2.id, reset: true }),
    })
  );
  assert.equal(resetAgain.status, 200);

  setManagerStaffTestAuth(async () => sessionUser('floor-only', 'FLOOR_STAFF'));
  const floorPatch = await PATCH(
    new NextRequest('http://localhost/api/orders/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(storePatch(store1.id)),
    })
  );
  assert.equal(floorPatch.status, 403);

  const after = await snapshotStoreSettings();
  assert.equal(after.count, storeSettingsCountBefore);
  assert.equal(after.count, before.count);
  assert.deepEqual(after.latest, before.latest);
  assert.deepEqual(after.forStore1, before.forStore1);
  assert.deepEqual(after.forStore2, before.forStore2);

  setManagerStaffTestAuth(async () => sessionUser(sm2Id, 'STORE_MANAGER'));
  const getOtherStore =
    store1.id !== store2.id
      ? await GET(
          new NextRequest(
            `http://localhost/api/orders/settings?storeId=${encodeURIComponent(store1.id)}`
          )
        )
      : null;
  if (getOtherStore) assert.equal(getOtherStore.status, 403);

  setManagerStaffTestAuth(async () => sessionUser(sm1Id, 'STORE_MANAGER'));
  const getDefaultsView = await GET(
    new NextRequest('http://localhost/api/orders/settings?view=defaults')
  );
  assert.equal(getDefaultsView.status, 200);
  const defaultsJson = (await getDefaultsView.json()) as { permissions?: { canEditDefaults?: boolean } };
  assert.equal(defaultsJson.permissions?.canEditDefaults, false);
});