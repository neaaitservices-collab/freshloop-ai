import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { NextRequest } from 'next/server';
import { PATCH as patchUser } from '@/app/api/users/[id]/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { loadAllStoresCondensedInventory } from '@/lib/domains/stats/allStoresCondensedInventory';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

function sessionUser(id: string, role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@im-scope.test`,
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

test('all-stores inventory manager operational scope follows a concrete cookie store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `asim-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraProductIds: string[] = [];
  const extraUserIds: string[] = [];
  const extraTxnIds: string[] = [];

  t.after(async () => {
    clearScopeTestHooks();
    if (extraTxnIds.length) {
      await prisma.inventoryTransaction.deleteMany({ where: { id: { in: extraTxnIds } } });
    }
    if (extraProductIds.length) {
      await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: extraProductIds } } });
      await prisma.inventoryLot.deleteMany({ where: { productId: { in: extraProductIds } } });
      await prisma.product.deleteMany({ where: { id: { in: extraProductIds } } });
    }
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

  const allStoresIm = await prisma.user.create({
    data: {
      name: `All stores IM ${tag}`,
      email: `im-all-${tag}@im-scope.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: null,
    },
  });
  extraUserIds.push(allStoresIm.id);

  const pinnedIm = await prisma.user.create({
    data: {
      name: `Pinned IM ${tag}`,
      email: `im-pin-${tag}@im-scope.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: storeA.id,
    },
  });
  extraUserIds.push(pinnedIm.id);

  const product = await prisma.product.create({
    data: {
      name: `IM scope ${tag}`,
      department: 'PRODUCE',
      casePackSize: 1,
      catalogActive: true,
    },
  });
  extraProductIds.push(product.id);

  const txnA = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: allStoresIm.id,
      qtyChange: 7,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: `${tag}-a`,
      storeId: storeA.id,
    },
  });
  extraTxnIds.push(txnA.id);
  const txnB = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: allStoresIm.id,
      qtyChange: 11,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: `${tag}-b`,
      storeId: storeB.id,
    },
  });
  extraTxnIds.push(txnB.id);

  setScopeAuth(sessionUser(allStoresIm.id, 'INVENTORY_MANAGER'));
  setScopeCookie(storeB.id);
  const allStoresScope = await getOperationalStoreForRequest();
  assert.equal(allStoresScope.storeId, storeB.id);
  const storeBLevels = await getOperationalStockLevels(allStoresScope, { bypassCache: true });
  const storeBRow = storeBLevels.find((row) => row.productId === product.id);
  assert.equal(storeBRow?.onHand, 11);

  setScopeAuth(sessionUser(pinnedIm.id, 'INVENTORY_MANAGER'));
  setScopeCookie(storeB.id);
  const pinnedScope = await getOperationalStoreForRequest();
  assert.equal(pinnedScope.storeId, storeA.id);
  const storeALevels = await getOperationalStockLevels(pinnedScope, { bypassCache: true });
  const storeARow = storeALevels.find((row) => row.productId === product.id);
  assert.equal(storeARow?.onHand, 7);

  const condensed = await loadAllStoresCondensedInventory({});
  assert.equal(condensed.stores.some((store) => store.id === storeA.id), true);
  assert.equal(condensed.stores.some((store) => store.id === storeB.id), true);
  const condensedRow = condensed.rows.find((row) => row.productId === product.id);
  assert.ok(condensedRow);
  assert.equal(condensedRow?.cells[storeA.id]?.onHand, 7);
  assert.equal(condensedRow?.cells[storeB.id]?.onHand, 11);
});

function staffActor(user: {
  id: string;
  name: string;
  email: string;
  role: AuthSessionUser['role'];
  position: string;
}): AuthSessionUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    position: user.position,
    hourlyRate: 20,
  };
}

function patchStaff(id: string, body: Record<string, unknown>) {
  return patchUser(
    new NextRequest(`http://localhost/api/users/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

test('PATCH /api/users/[id] position-driven demotion without body.role resets all-stores assignment', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `im-pos-${Date.now()}-${randomUUID().slice(0, 6)}`;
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
  const defaultStoreId = stores[0]!.id;

  const admin = await prisma.user.create({
    data: {
      name: `Owner ${tag}`,
      email: `owner-${tag}@im-scope.test`,
      position: 'Owner',
      role: 'ADMIN',
      storeId: null,
    },
  });
  extraUserIds.push(admin.id);

  const target = await prisma.user.create({
    data: {
      name: `All stores IM ${tag}`,
      email: `im-pos-${tag}@im-scope.test`,
      position: 'Inventory',
      role: 'INVENTORY_MANAGER',
      storeId: null,
    },
  });
  extraUserIds.push(target.id);

  const actor = staffActor(admin);
  setAdminStaffTestAuth(async () => actor);
  setManagerStaffTestAuth(async () => actor);

  const rejected = await patchStaff(target.id, {
    name: target.name,
    email: target.email,
    position: 'Produce floor',
    storeId: null,
  });
  assert.equal(rejected.status, 400);
  const afterReject = await prisma.user.findUnique({
    where: { id: target.id },
    select: { role: true, storeId: true },
  });
  assert.equal(afterReject?.role, 'INVENTORY_MANAGER');
  assert.equal(afterReject?.storeId, null);

  const demoted = await patchStaff(target.id, {
    name: target.name,
    email: target.email,
    position: 'Produce floor',
  });
  assert.equal(demoted.status, 200);
  const afterDemote = await prisma.user.findUnique({
    where: { id: target.id },
    select: { role: true, storeId: true },
  });
  assert.equal(afterDemote?.role, 'FLOOR_STAFF');
  assert.equal(afterDemote?.storeId, defaultStoreId);
});

test('PATCH /api/users/[id] store manager demotion cannot leave all-stores storeId null', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `im-mgr-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraUserIds: string[] = [];
  t.after(async () => {
    setAdminStaffTestAuth(null);
    setManagerStaffTestAuth(null);
    clearScopeTestHooks();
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
  const storeA = stores[0]!;
  const defaultStoreId = storeA.id;

  const manager = await prisma.user.create({
    data: {
      name: `Manager ${tag}`,
      email: `mgr-${tag}@im-scope.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      storeId: storeA.id,
    },
  });
  extraUserIds.push(manager.id);

  const target = await prisma.user.create({
    data: {
      name: `All stores IM ${tag}`,
      email: `im-mgr-${tag}@im-scope.test`,
      position: 'Inventory',
      role: 'INVENTORY_MANAGER',
      storeId: null,
    },
  });
  extraUserIds.push(target.id);

  const actor = staffActor(manager);
  setManagerStaffTestAuth(async () => actor);
  setScopeAuth(actor);
  setScopeCookie(storeA.id);

  const response = await patchStaff(target.id, {
    name: target.name,
    email: target.email,
    position: 'Produce floor',
  });
  const after = await prisma.user.findUnique({
    where: { id: target.id },
    select: { role: true, storeId: true },
  });
  assert.ok(after);
  if (response.status === 200) {
    assert.equal(after.role, 'FLOOR_STAFF');
    assert.equal(after.storeId, defaultStoreId);
  } else {
    assert.equal(response.status, 403);
    assert.equal(after.role, 'INVENTORY_MANAGER');
    assert.equal(after.storeId, null);
  }
  assert.equal(after.role === 'FLOOR_STAFF' && after.storeId === null, false);
});
