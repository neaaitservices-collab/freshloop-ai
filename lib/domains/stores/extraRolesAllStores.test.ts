import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/stores/active/route';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import {
  isOperationalStoreSwitchEligible,
  operationalStoreSwitcherFlags,
} from '@/lib/domains/stores/operationalStoreSwitch';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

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

function extraImSession(id: string): AuthSessionUser {
  return {
    id,
    name: 'Extra IM',
    email: `${id}@extra-im-switch.test`,
    role: 'FLOOR_STAFF',
    extraRoles: ['INVENTORY_MANAGER'],
    position: 'Produce floor',
    hourlyRate: null,
  };
}

function setSwitchAuth(user: AuthSessionUser | null) {
  (
    globalThis as {
      __freshloopOperationalStoreSwitchTestAuth?: (() => Promise<AuthSessionUser | null>) | null;
    }
  ).__freshloopOperationalStoreSwitchTestAuth = async () => user;
}

function clearSwitchAuth() {
  (
    globalThis as {
      __freshloopOperationalStoreSwitchTestAuth?: (() => Promise<AuthSessionUser | null>) | null;
    }
  ).__freshloopOperationalStoreSwitchTestAuth = null;
}

test('GET/POST /api/stores/active allow extra INVENTORY_MANAGER with null store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `xrim-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraUserIds: string[] = [];

  t.after(async () => {
    clearSwitchAuth();
    if (extraUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  let dbStores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (dbStores.length === 0) {
    const created = await prisma.store.create({ data: { slug: `${tag}-a`, name: `Temp A ${tag}` } });
    extraStoreIds.push(created.id);
    dbStores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  if (dbStores.length < 2) {
    const created = await prisma.store.create({ data: { slug: `${tag}-b`, name: `Temp B ${tag}` } });
    extraStoreIds.push(created.id);
    dbStores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const storeB = dbStores[1]!;

  const extraIm = await prisma.user.create({
    data: {
      name: `Extra IM ${tag}`,
      email: `extra-im-${tag}@extra-im-switch.test`,
      position: 'Produce floor',
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      storeId: null,
      passwordHash: 'hash',
    },
  });
  extraUserIds.push(extraIm.id);

  setSwitchAuth(extraImSession(extraIm.id));
  const getRes = await GET();
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as {
    success?: boolean;
    activeStoreId?: string;
    stores?: { id: string }[];
  };
  assert.equal(getJson.success, true);
  assert.equal((getJson.stores ?? []).length >= 2, true);
  assert.notEqual(getJson.activeStoreId, 'all');

  const postRes = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: storeB.id }),
    })
  );
  assert.equal(postRes.status, 200);
  const setCookie = postRes.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /freshloop_active_store=/);
  assert.match(setCookie, new RegExp(storeB.id));
});
