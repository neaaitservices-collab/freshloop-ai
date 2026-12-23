import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { countStoreIdForRequest } from '@/lib/domains/stores/countStoreScope';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { deleteCountSession } from '@/lib/domains/inventory/countSessions/countSessions';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';

test('countStoreIdForRequest matches callerStoreId with one store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const storeCount = await prisma.store.count();
  if (storeCount !== 1) {
    t.skip('requires exactly one store on CI baseline');
    return;
  }
  assert.equal(await countStoreIdForRequest(), await callerStoreId(prisma));
});

test('multi-store delete other store session returns 404 COUNT_SESSION_NOT_FOUND', async (t) => {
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
  const suffix = `s4-count-${Date.now()}`;
  const manager = await prisma.user.create({
    data: {
      name: 'Mgr A',
      email: `mgr-s4-${suffix}@freshloop.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      passwordHash: 'test',
      storeId: storeA.id,
    },
  });
  const session = await prisma.countSession.create({
    data: {
      storeId: storeB.id,
      status: 'DRAFT',
      startedBy: manager.id,
      assignedStaffIds: [],
    },
    select: { id: true },
  });
  t.after(async () => {
    await prisma.countSession.deleteMany({ where: { id: session.id } });
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } });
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

  await assert.rejects(
    () => deleteCountSession({ sessionId: session.id, actorId: manager.id }),
    (error: unknown) =>
      error instanceof InventoryLedgerError &&
      error.code === 'COUNT_SESSION_NOT_FOUND' &&
      error.statusCode === 404
  );
});