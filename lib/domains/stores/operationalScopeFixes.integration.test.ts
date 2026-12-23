import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH as patchUser } from '@/app/api/users/[id]/route';
import { PATCH as patchLots } from '@/app/api/inventory/lots/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { InventoryLocation } from '@prisma/client';

test('STORE_MANAGER PATCH other-store staff returns 404 without preloaded storeId', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const suffix = `ops-fix-${Date.now()}`;
  const storeA = stores[0]!;
  const storeB = stores[1]!;

  const manager = await prisma.user.create({
    data: {
      name: 'Mgr A',
      email: `mgr-a-${suffix}@freshloop.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      passwordHash: 'test',
      storeId: storeA.id,
    },
  });
  const otherStoreStaff = await prisma.user.create({
    data: {
      name: 'Floor B',
      email: `floor-b-${suffix}@freshloop.test`,
      position: 'Floor associate',
      role: 'FLOOR_STAFF',
      passwordHash: 'test',
      storeId: storeB.id,
    },
  });

  t.after(async () => {
    await prisma.user.deleteMany({
      where: { email: { contains: suffix } },
    });
  });

  setManagerStaffTestAuth(
    (): Promise<AuthSessionUser> =>
      Promise.resolve({
        id: manager.id,
        name: manager.name,
        email: manager.email,
        role: 'STORE_MANAGER',
        position: manager.position,
        hourlyRate: 20,
      })
  );
  t.after(() => setManagerStaffTestAuth(null));

  const response = await patchUser(
    new NextRequest(`http://localhost/api/users/${otherStoreStaff.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: otherStoreStaff.name,
        email: otherStoreStaff.email,
      }),
    }),
    { params: Promise.resolve({ id: otherStoreStaff.id }) }
  );
  assert.equal(response.status, 404);
});

test('PATCH /api/inventory/lots returns 404 for another store lot', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const product = await prisma.product.findFirst({
    where: { catalogActive: true },
    select: { id: true },
  });
  if (!product) {
    t.skip('no product');
    return;
  }
  const suffix = `lot-fix-${Date.now()}`;
  const manager = await prisma.user.create({
    data: {
      name: 'Inv Mgr',
      email: `inv-mgr-${suffix}@freshloop.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      passwordHash: 'test',
      storeId: storeA.id,
    },
  });
  const lot = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 5,
      unitCostAtTime: 1,
      receivedAt: new Date(),
      storeId: storeB.id,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.delete({ where: { id: lot.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: manager.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(
    (): Promise<AuthSessionUser> =>
      Promise.resolve({
        id: manager.id,
        name: manager.name,
        email: manager.email,
        role: 'INVENTORY_MANAGER',
        position: manager.position,
        hourlyRate: 20,
      })
  );
  t.after(() => setManagerStaffTestAuth(null));

  const response = await patchLots(
    new NextRequest('http://localhost/api/inventory/lots', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        productId: product.id,
        lotId: lot.id,
        expirationDate: new Date().toISOString(),
      }),
    })
  );
  assert.equal(response.status, 404);
});