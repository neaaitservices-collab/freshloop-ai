import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  assertCountSessionAccessById,
  assignCountSessionStaff,
  listAssignedDraftSessions,
  normalizeAssignedStaffIds,
  validateAssignedStaffIds,
} from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import {
  createCountSession,
  listCountSessions,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function createStaff(input: {
  stamp: string;
  suffix: string;
  role: 'RECEIVING_CLERK' | 'FLOOR_STAFF' | 'STORE_MANAGER' | 'DELI_CHEF';
  deactivatedAt?: Date | null;
}) {
  return prisma.user.create({
    data: {
      name: `Assign ${input.suffix} ${input.stamp}`,
      email: `assign-${input.suffix}-${input.stamp}@freshloop.test`,
      position: 'Staff',
      role: input.role,
      passwordHash: 'hash',
      deactivatedAt: input.deactivatedAt ?? null,
    },
  });
}

test('count session assignment helpers', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await ensureCountSessionsFixtureStore();

  const manager = await createStaff({ stamp, suffix: 'mgr', role: 'STORE_MANAGER' });
  const clerk = await createStaff({ stamp, suffix: 'clerk', role: 'RECEIVING_CLERK' });
  const floor = await createStaff({ stamp, suffix: 'floor', role: 'FLOOR_STAFF' });
  const deli = await createStaff({ stamp, suffix: 'deli', role: 'DELI_CHEF' });
  const deactivated = await createStaff({
    stamp,
    suffix: 'off',
    role: 'RECEIVING_CLERK',
    deactivatedAt: new Date(),
  });

  const product = await prisma.product.create({
    data: {
      name: `Assign count product ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  const sessionIds: string[] = [];

  t.after(async () => {
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    for (const id of sessionIds) {
      await prisma.countSession.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    for (const row of [manager, clerk, floor, deli, deactivated]) {
      await prisma.user.delete({ where: { id: row.id } }).catch(() => undefined);
    }
  });

  assert.deepEqual(normalizeAssignedStaffIds([' a ', '', 'b', 'a', 'b ']), ['a', 'b']);

  const validIds = await validateAssignedStaffIds([clerk.id, floor.id]);
  assert.deepEqual(validIds, [clerk.id, floor.id]);

  await assert.rejects(
    () => validateAssignedStaffIds([manager.id]),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_ASSIGNEE_INVALID');
      assert.equal(error.statusCode, 400);
      return true;
    }
  );

  for (const badId of [deli.id, deactivated.id, `missing-${stamp}`]) {
    await assert.rejects(
      () => validateAssignedStaffIds([badId]),
      (error: unknown) => {
        assert.ok(error instanceof InventoryLedgerError);
        assert.equal(error.code, 'COUNT_ASSIGNEE_INVALID');
        return true;
      }
    );
  }

  const tooMany = Array.from({ length: 51 }, (_, index) => `id-${index}`);
  await assert.rejects(
    () => validateAssignedStaffIds(tooMany),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_ASSIGNEE_INVALID');
      return true;
    }
  );

  const withAssignees = await createCountSession({
    actorId: manager.id,
    scopeLocation: InventoryLocation.Main_Storage,
    assignedStaffIds: [clerk.id, ` ${floor.id} `],
  });
  sessionIds.push(withAssignees.id);
  assert.deepEqual(withAssignees.assignedStaffIds, [clerk.id, floor.id]);

  const managerOnly = await createCountSession({
    actorId: manager.id,
    scopeDepartment: 'GROCERY',
  });
  sessionIds.push(managerOnly.id);
  assert.deepEqual(managerOnly.assignedStaffIds, []);

  const assignedSession = await createCountSession({
    actorId: manager.id,
    scopeLocation: InventoryLocation.Main_Storage,
    assignedStaffIds: [clerk.id],
  });
  sessionIds.push(assignedSession.id);

  await upsertCountLine({
    sessionId: assignedSession.id,
    actorId: clerk.id,
    actorRole: 'RECEIVING_CLERK',
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 2,
    unit: 'units',
  });

  await assert.rejects(
    () =>
      upsertCountLine({
        sessionId: managerOnly.id,
        actorId: clerk.id,
        actorRole: 'RECEIVING_CLERK',
        productId: product.id,
        location: InventoryLocation.Main_Storage,
        quantity: 1,
        unit: 'units',
      }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_NOT_ASSIGNED');
      return true;
    }
  );

  await upsertCountLine({
    sessionId: managerOnly.id,
    actorId: manager.id,
    actorRole: 'STORE_MANAGER',
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 1,
    unit: 'units',
  });

  const managerList = await listCountSessions(40, { actorId: manager.id, role: 'STORE_MANAGER' });
  assert.ok(managerList.some((row) => row.id === managerOnly.id));

  const clerkList = await listCountSessions(40, { actorId: clerk.id, role: 'RECEIVING_CLERK' });
  assert.ok(clerkList.every((row) => row.status === 'DRAFT'));
  assert.ok(clerkList.some((row) => row.id === assignedSession.id));
  assert.equal(
    clerkList.some((row) => row.id === managerOnly.id),
    false
  );

  const updated = await assignCountSessionStaff({
    sessionId: assignedSession.id,
    assignedStaffIds: [floor.id],
  });
  assert.deepEqual(updated.assignedStaffIds, [floor.id]);

  await prisma.countSession.update({
    where: { id: assignedSession.id },
    data: { status: 'SUBMITTED' },
  });
  await assert.rejects(
    () =>
      assignCountSessionStaff({
        sessionId: assignedSession.id,
        assignedStaffIds: [clerk.id],
      }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_SESSION_CLOSED');
      assert.equal(error.statusCode, 409);
      return true;
    }
  );

  const assignedRows = await listAssignedDraftSessions({
    actorId: clerk.id,
    role: 'RECEIVING_CLERK',
  });
  assert.ok(assignedRows.every((row) => row.id !== managerOnly.id));

  const managerDrafts = await listAssignedDraftSessions({
    actorId: manager.id,
    role: 'STORE_MANAGER',
  });
  assert.ok(managerDrafts.length >= 1);

  await assert.rejects(
    () =>
      assertCountSessionAccessById({
        sessionId: `missing-session-${stamp}`,
        actorId: clerk.id,
        role: 'RECEIVING_CLERK',
      }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_SESSION_NOT_FOUND');
      assert.equal(error.statusCode, 404);
      return true;
    }
  );
});