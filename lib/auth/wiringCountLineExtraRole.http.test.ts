import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { NextRequest } from 'next/server';
import { POST as postCountLine } from '@/app/api/count-sessions/[id]/lines/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { createCountSession, upsertCountLine } from '@/lib/domains/inventory/countSessions/countSessions';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function staff(
  role: AuthSessionUser['role'],
  id: string,
  extraRoles?: AuthSessionUser['extraRoles']
): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@wiring.test`,
    role,
    extraRoles: extraRoles ?? [],
    position: 'Staff',
    hourlyRate: null,
  };
}

test('extra-role managers can save lines on unassigned draft counts', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = randomUUID().slice(0, 8);
  await ensureCountSessionsFixtureStore();
  const managerId = `mgr-${stamp}`;
  const floorId = `floor-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Wiring count ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: managerId,
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(async () => staff('STORE_MANAGER', managerId));
  const session = await createCountSession({
    actorId: managerId,
    scopeLocation: InventoryLocation.Main_Storage,
    assignedStaffIds: [],
  });

  const saved = await upsertCountLine({
    sessionId: session.id,
    actorId: floorId,
    actorRole: 'FLOOR_STAFF',
    actorExtraRoles: ['INVENTORY_MANAGER'],
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 4,
    unit: 'units',
  });
  assert.equal(saved.countedQty, 4);

  await assert.rejects(
    () =>
      upsertCountLine({
        sessionId: session.id,
        actorId: floorId,
        actorRole: 'FLOOR_STAFF',
        actorExtraRoles: [],
        productId: product.id,
        location: InventoryLocation.Main_Storage,
        quantity: 3,
        unit: 'units',
      }),
    (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 403
  );

  setOperationalStaffTestAuth(async () =>
    staff('RECEIVING_CLERK', floorId, ['STORE_MANAGER'])
  );
  const res = await postCountLine(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/lines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: product.id,
        location: InventoryLocation.Main_Storage,
        quantity: 4,
        unit: 'units',
      }),
    }),
    { params: Promise.resolve({ id: session.id }) }
  );
  assert.equal(res.status, 200);

  setOperationalStaffTestAuth(async () => staff('FLOOR_STAFF', floorId, []));
  const denied = await postCountLine(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/lines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: product.id,
        location: InventoryLocation.Main_Storage,
        quantity: 2,
        unit: 'units',
      }),
    }),
    { params: Promise.resolve({ id: session.id }) }
  );
  assert.equal(denied.status, 403);
});