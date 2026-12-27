import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as postSetupLink } from '@/app/api/users/[id]/setup-link/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests, isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

function actor(role: AuthSessionUser['role'], id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@setup-scope.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

function setScopeAuth(user: AuthSessionUser | null) {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<AuthSessionUser | null>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = async () => user;
}

function setScopeCookie(storeId: string | null) {
  (globalThis as { __freshloopActiveStoreCookieTest?: string | null }).__freshloopActiveStoreCookieTest =
    storeId;
}

function clearScopeTestHooks() {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<AuthSessionUser | null>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = null;
  delete (globalThis as { __freshloopActiveStoreCookieTest?: string | null })
    .__freshloopActiveStoreCookieTest;
}

test('setup link respects operational store for multi-store managers', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = randomUUID().slice(0, 8);
  const extraStoreIds: string[] = [];
  const extraUserIds: string[] = [];

  t.after(async () => {
    clearScopeTestHooks();
    setManagerStaffTestAuth(null);
    if (extraUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  const stores = await prisma.store.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  let storeA = stores[0]?.id ?? null;
  let storeB = stores[1]?.id ?? null;
  if (!storeB) {
    const created = await prisma.store.create({
      data: { slug: `wiring-b-${tag}`, name: `Wiring B ${tag}` },
    });
    storeB = created.id;
    extraStoreIds.push(created.id);
  }
  if (!storeA) {
    const created = await prisma.store.create({
      data: { slug: `wiring-a-${tag}`, name: `Wiring A ${tag}` },
    });
    storeA = created.id;
    extraStoreIds.push(created.id);
  }
  assert.ok(storeA && storeB);

  const managerA = `sm-a-${tag}`;
  const floorA = `floor-a-${tag}`;
  const floorB = `floor-b-${tag}`;
  await prisma.user.createMany({
    data: [
      {
        id: managerA,
        email: `${managerA}@test`,
        name: 'Manager A',
        role: 'STORE_MANAGER',
        storeId: storeA,
        passwordHash: 'hash',
        credentialVersion: 1,
        position: 'Manager',
      },
      {
        id: floorA,
        email: `${floorA}@test`,
        name: 'Floor A',
        role: 'FLOOR_STAFF',
        storeId: storeA,
        passwordHash: 'hash',
        credentialVersion: 1,
        position: 'Staff',
      },
      {
        id: floorB,
        email: `${floorB}@test`,
        name: 'Floor B',
        role: 'FLOOR_STAFF',
        storeId: storeB,
        passwordHash: 'hash',
        credentialVersion: 1,
        position: 'Staff',
      },
    ],
  });
  extraUserIds.push(managerA, floorA, floorB);

  setScopeAuth(actor('STORE_MANAGER', managerA));
  setScopeCookie(storeA);
  setManagerStaffTestAuth(async () => actor('STORE_MANAGER', managerA));

  async function call(targetId: string) {
    const response = await postSetupLink(
      new NextRequest(`http://localhost/api/users/${targetId}/setup-link`, { method: 'POST' }),
      { params: Promise.resolve({ id: targetId }) }
    );
    const body = (await response.json()) as { success?: boolean; setupUrl?: string; error?: string };
    return { response, body };
  }

  const sameStore = await call(floorA);
  assert.equal(sameStore.response.status, 200);
  assert.equal(sameStore.body.success, true);
  assert.match(sameStore.body.setupUrl ?? '', /\/reset-password\?/);

  const otherStore = await call(floorB);
  assert.equal(otherStore.response.status, 404);
  assert.equal(otherStore.body.success, false);
  assert.equal(otherStore.body.setupUrl, undefined);
  assert.equal(otherStore.body.error, 'Employee not found.');

  setManagerStaffTestAuth(async () => actor('ADMIN', `admin-${tag}`));
  setScopeAuth(actor('ADMIN', `admin-${tag}`));
  const admin = await call(floorB);
  assert.equal(admin.response.status, 200);
  assert.equal(admin.body.success, true);
});