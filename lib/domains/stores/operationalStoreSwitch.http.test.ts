import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/stores/active/route';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import type { RoleName } from '@/lib/utils/roles';

function sessionUser(id: string, role: RoleName): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@stores-switch.test`,
    role,
    position: 'Staff',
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

test('GET/POST /api/stores/active returns 401 when signed out', async () => {
  setSwitchAuth(null);
  const getRes = await GET();
  assert.equal(getRes.status, 401);
  const postRes = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: randomUUID() }),
    })
  );
  assert.equal(postRes.status, 401);
  clearSwitchAuth();
});

test('GET/POST /api/stores/active eligibility and cookie switch', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `oss-${Date.now()}`;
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

  let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length === 0) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-a`, name: `Temp A ${tag}` },
    });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  if (stores.length < 2) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-b`, name: `Temp B ${tag}` },
    });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;

  async function createStaff(role: RoleName, storeId: string | null) {
    const user = await prisma.user.create({
      data: {
        name: `${role} ${tag}`,
        email: `${role.toLowerCase()}-${tag}-${randomUUID().slice(0, 6)}@stores-switch.test`,
        position: role,
        role,
        storeId,
      },
    });
    extraUserIds.push(user.id);
    return user;
  }

  const pinnedIm = await createStaff('INVENTORY_MANAGER', storeA.id);
  const storeManager = await createStaff('STORE_MANAGER', storeA.id);
  const clerk = await createStaff('RECEIVING_CLERK', storeA.id);
  const allStoresIm = await createStaff('INVENTORY_MANAGER', null);
  const admin = await createStaff('ADMIN', null);

  setSwitchAuth(sessionUser(pinnedIm.id, 'INVENTORY_MANAGER'));
  assert.equal((await GET()).status, 403);

  setSwitchAuth(sessionUser(storeManager.id, 'STORE_MANAGER'));
  assert.equal((await GET()).status, 403);

  setSwitchAuth(sessionUser(clerk.id, 'RECEIVING_CLERK'));
  assert.equal((await GET()).status, 403);

  setSwitchAuth(sessionUser(allStoresIm.id, 'INVENTORY_MANAGER'));
  const imGet = await GET();
  assert.equal(imGet.status, 200);
  const imJson = (await imGet.json()) as {
    success: boolean;
    activeStoreId: string;
    stores: { id: string }[];
  };
  assert.equal(imJson.success, true);
  assert.equal(imJson.stores.length >= 2, true);
  assert.notEqual(imJson.activeStoreId, 'all');

  const allRejected = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: 'all' }),
    })
  );
  assert.equal(allRejected.status, 400);

  const unknown = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: randomUUID() }),
    })
  );
  assert.equal(unknown.status, 400);

  const switched = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: storeB.id }),
    })
  );
  assert.equal(switched.status, 200);
  const setCookie = switched.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /freshloop_active_store=/);
  assert.match(setCookie, new RegExp(storeB.id));

  setSwitchAuth(sessionUser(admin.id, 'ADMIN'));
  const adminGet = await GET();
  assert.equal(adminGet.status, 200);
  const adminPost = await POST(
    new NextRequest('http://localhost/api/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: storeA.id }),
    })
  );
  assert.equal(adminPost.status, 200);
});
