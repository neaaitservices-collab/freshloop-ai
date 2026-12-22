import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  createCountRequest,
  startCountFromRequest,
} from '@/lib/domains/inventory/countSessions/countRequests';
import {
  createCountSession,
  getCountSessionDetail,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';

const hasDb = canRunDbIntegrationTests();

function user(role: AuthSessionUser['role'], id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('blind count hides expected and snapshots ledger at count time', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await ensureCountSessionsFixtureStore();
  const product = await prisma.product.create({
    data: {
      name: `Count scratch ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1.5,
      retailPrice: 4,
      catalogActive: true,
    },
  });
  const staffId = `mgr-${stamp}`;
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1.5,
      referenceId: `RCV-${stamp}`,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const session = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
  });

  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 8,
    unit: 'units',
  });
  assert.equal('expectedQtyAtCount' in line, false);

  const clerkView = await getCountSessionDetail({ sessionId: session.id, hideExpected: true });
  assert.equal(clerkView.lines[0]?.countedQty, 8);
  assert.equal('expectedQtyAtCount' in (clerkView.lines[0] ?? {}), false);

  const managerView = await getCountSessionDetail({ sessionId: session.id, hideExpected: false });
  assert.equal((managerView.lines[0] as { expectedQtyAtCount?: number }).expectedQtyAtCount, 10);

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: -2,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Main_Storage,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 1.5,
      referenceId: `SALE-${stamp}`,
    },
  });
  assert.equal((managerView.lines[0] as { expectedQtyAtCount?: number }).expectedQtyAtCount, 10);

  const creditLine = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 0,
    unit: 'units',
    pendingVendorCredit: true,
  });
  assert.equal(creditLine.pendingVendorCredit, true);
  const afterCredit = await getCountSessionDetail({ sessionId: session.id, hideExpected: false });
  assert.equal((afterCredit.lines[0] as { expectedQtyAtCount?: number | null }).expectedQtyAtCount, null);
});

test('createCountSession does not reuse department draft for location-scoped counts', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await ensureCountSessionsFixtureStore();
  const storeId = await callerStoreId(prisma);
  const staffId = `loc-guard-${stamp}`;

  t.after(async () => {
    const open = await prisma.countRequest.findMany({
      where: { storeId, createdBy: staffId, status: { in: ['OPEN', 'STARTED'] } },
      select: { id: true },
    });
    const requestIds = open.map((row) => row.id);
    if (requestIds.length > 0) {
      await prisma.countSession
        .updateMany({
          where: { countRequestId: { in: requestIds } },
          data: { countRequestId: null },
        })
        .catch(() => undefined);
    }
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId, createdBy: staffId } }).catch(() => undefined);
  });

  const department = 'PANTRY';
  const request = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'DEPARTMENTS',
    departments: [department],
  });
  const fromRequest = await startCountFromRequest({ actorId: staffId, requestId: request.id });
  assert.equal(fromRequest.scopeDepartment, department);
  assert.equal(fromRequest.scopeLocation, null);

  const locationScoped = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
    scopeDepartment: department,
  });
  assert.notEqual(locationScoped.id, fromRequest.id);
  assert.equal(locationScoped.scopeLocation, InventoryLocation.Main_Storage);

  const deptWide = await createCountSession({
    actorId: staffId,
    scopeDepartment: department,
  });
  assert.equal(deptWide.id, fromRequest.id);
});