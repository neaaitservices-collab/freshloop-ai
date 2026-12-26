import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/users/route';
import { PATCH } from '@/app/api/users/[id]/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

function actor(id: string, role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@extra-roles.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
    extraRoles: [],
  };
}

test('extra roles staff API rules', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `xr-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraUserIds: string[] = [];

  t.after(async () => {
    setAdminStaffTestAuth(null);
    setManagerStaffTestAuth(null);
    if (extraUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length === 0) {
    const created = await prisma.store.create({ data: { slug: `${tag}-a`, name: `Temp A ${tag}` } });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  if (stores.length < 2) {
    const created = await prisma.store.create({ data: { slug: `${tag}-b`, name: `Temp B ${tag}` } });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const defaultStore = stores[0]!;

  const owner = await prisma.user.create({
    data: {
      name: `Owner ${tag}`,
      email: `owner-${tag}@extra-roles.test`,
      position: 'Owner',
      role: 'ADMIN',
      passwordHash: 'hash',
    },
  });
  extraUserIds.push(owner.id);

  const manager = await prisma.user.create({
    data: {
      name: `Manager ${tag}`,
      email: `mgr-${tag}@extra-roles.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      passwordHash: 'hash',
      storeId: defaultStore.id,
    },
  });
  extraUserIds.push(manager.id);

  setAdminStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  setManagerStaffTestAuth(async () => actor(owner.id, 'ADMIN'));

  const created = await POST(
    new NextRequest('http://localhost/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Hire ${tag}`,
        email: `hire-${tag}@extra-roles.test`,
        position: 'Produce floor',
        hourlyRate: 18,
        extraRoles: ['DELI_CHEF'],
      }),
    })
  );
  const createdBody = (await created.json()) as {
    success?: boolean;
    error?: string;
    user?: { id?: string; extraRoles?: string[] };
  };
  assert.equal(created.status, 200, createdBody.error);
  assert.deepEqual(createdBody.user?.extraRoles, ['DELI_CHEF']);
  const hireId = createdBody.user?.id;
  assert.ok(hireId);
  extraUserIds.push(hireId);

  const adminAsExtra = await POST(
    new NextRequest('http://localhost/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Bad ${tag}`,
        email: `bad-${tag}@extra-roles.test`,
        position: 'Produce floor',
        extraRoles: ['ADMIN'],
      }),
    })
  );
  const adminAsExtraBody = (await adminAsExtra.json()) as { error?: string };
  assert.equal(adminAsExtra.status, 400);
  assert.equal(adminAsExtraBody.error, 'Admin cannot be an extra role.');

  setManagerStaffTestAuth(async () => actor(manager.id, 'STORE_MANAGER'));
  const managerCreate = await POST(
    new NextRequest('http://localhost/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Mgr hire ${tag}`,
        email: `mgr-hire-${tag}@extra-roles.test`,
        position: 'Produce floor',
        extraRoles: ['DELI_CHEF'],
      }),
    })
  );
  const managerCreateBody = (await managerCreate.json()) as { error?: string };
  assert.equal(managerCreate.status, 403);
  assert.equal(managerCreateBody.error, 'Only an owner can change extra roles.');

  setAdminStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  setManagerStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  const patched = await PATCH(
    new NextRequest(`http://localhost/api/users/${hireId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Hire ${tag}`,
        email: `hire-${tag}@extra-roles.test`,
        extraRoles: ['RECEIVING_CLERK'],
      }),
    }),
    { params: Promise.resolve({ id: hireId }) }
  );
  const patchedBody = (await patched.json()) as {
    success?: boolean;
    error?: string;
    user?: { extraRoles?: string[] };
  };
  assert.equal(patched.status, 200, patchedBody.error);
  assert.deepEqual(patchedBody.user?.extraRoles, ['RECEIVING_CLERK']);

  const omitted = await PATCH(
    new NextRequest(`http://localhost/api/users/${hireId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Hire ${tag} renamed`,
        email: `hire-${tag}@extra-roles.test`,
      }),
    }),
    { params: Promise.resolve({ id: hireId }) }
  );
  const omittedBody = (await omitted.json()) as { error?: string; user?: { extraRoles?: string[] } };
  assert.equal(omitted.status, 200, omittedBody.error);
  assert.deepEqual(omittedBody.user?.extraRoles, ['RECEIVING_CLERK']);

  setManagerStaffTestAuth(async () => actor(manager.id, 'STORE_MANAGER'));
  const managerPatch = await PATCH(
    new NextRequest(`http://localhost/api/users/${hireId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Hire ${tag} renamed`,
        email: `hire-${tag}@extra-roles.test`,
        extraRoles: ['DELI_CHEF'],
      }),
    }),
    { params: Promise.resolve({ id: hireId }) }
  );
  const managerPatchBody = (await managerPatch.json()) as { error?: string };
  assert.equal(managerPatch.status, 403);
  assert.equal(managerPatchBody.error, 'Only an owner can change extra roles.');

  const target = await prisma.user.create({
    data: {
      name: `Strip ${tag}`,
      email: `strip-${tag}@extra-roles.test`,
      position: 'Produce floor',
      role: 'FLOOR_STAFF',
      extraRoles: ['DELI_CHEF'],
      passwordHash: 'hash',
      storeId: defaultStore.id,
    },
  });
  extraUserIds.push(target.id);

  const managerStrip = await PATCH(
    new NextRequest(`http://localhost/api/users/${target.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Strip ${tag}`,
        email: `strip-${tag}@extra-roles.test`,
        position: 'Deli production',
      }),
    }),
    { params: Promise.resolve({ id: target.id }) }
  );
  assert.equal(managerStrip.status, 403);

  setAdminStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  setManagerStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  const stripped = await PATCH(
    new NextRequest(`http://localhost/api/users/${target.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Strip ${tag}`,
        email: `strip-${tag}@extra-roles.test`,
        position: 'Deli production',
      }),
    }),
    { params: Promise.resolve({ id: target.id }) }
  );
  const strippedBody = (await stripped.json()) as {
    error?: string;
    user?: { role?: string; extraRoles?: string[] };
  };
  assert.equal(stripped.status, 200, strippedBody.error);
  assert.equal(strippedBody.user?.role, 'DELI_CHEF');
  assert.deepEqual(strippedBody.user?.extraRoles, []);

  const allStores = await prisma.user.create({
    data: {
      name: `All ${tag}`,
      email: `all-${tag}@extra-roles.test`,
      position: 'Produce floor',
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
      passwordHash: 'hash',
      storeId: null,
    },
  });
  extraUserIds.push(allStores.id);

  setAdminStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  setManagerStaffTestAuth(async () => actor(owner.id, 'ADMIN'));
  const reset = await PATCH(
    new NextRequest(`http://localhost/api/users/${allStores.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `All ${tag}`,
        email: `all-${tag}@extra-roles.test`,
        extraRoles: [],
      }),
    }),
    { params: Promise.resolve({ id: allStores.id }) }
  );
  const resetBody = (await reset.json()) as { error?: string };
  assert.equal(reset.status, 200, resetBody.error);
  const resetRow = await prisma.user.findUnique({
    where: { id: allStores.id },
    select: { storeId: true, extraRoles: true },
  });
  assert.deepEqual(resetRow?.extraRoles, []);
  assert.equal(resetRow?.storeId, defaultStore.id);
});
