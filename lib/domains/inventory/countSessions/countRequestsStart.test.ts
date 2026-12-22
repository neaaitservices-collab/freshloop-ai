import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as startCountRequestRoute } from '@/app/api/count-requests/[id]/start/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  createCountRequest,
  startCountFromRequest,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { addCalendarDays, torontoToday } from '@/lib/domains/stats/storeTime';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import {
  deleteCountApproveIdempotencyForSessionIds,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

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

async function clearOutstandingCountRequests(storeId: string, createdBy: string): Promise<void> {
  const open = await prisma.countRequest.findMany({
    where: { storeId, createdBy, status: { in: ['OPEN', 'STARTED'] } },
    select: { id: true },
  });
  if (open.length === 0) return;
  const ids = open.map((row) => row.id);
  await prisma.countSession.updateMany({
    where: { countRequestId: { in: ids } },
    data: { countRequestId: null },
  });
  await prisma.countRequest.deleteMany({ where: { id: { in: ids } } });
}

async function createClerk(stamp: string) {
  return prisma.user.create({
    data: {
      name: `Clerk ${stamp}`,
      email: `clerk-dc-${stamp}@freshloop.test`,
      position: 'Clerk',
      role: 'RECEIVING_CLERK',
      passwordHash: 'hash',
    },
  });
}

test('startCountFromRequest integration', { skip: !hasCiDb }, async (t) => {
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

  await t.test('reuses linked draft idempotently', async () => {
    const store = await ensureCountSessionsFixtureStore();
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const managerId = `start-idem-${stamp}`;
    const clerk = await createClerk(stamp);

    t.after(async () => {
      setManagerStaffTestAuth(null);
      const sessions = await prisma.countSession.findMany({
        where: { startedBy: managerId },
        select: { id: true },
      });
      await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
      await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
      await prisma.countRequest
        .deleteMany({ where: { storeId: store.id, createdBy: managerId } })
        .catch(() => undefined);
      await prisma.user.delete({ where: { id: clerk.id } }).catch(() => undefined);
    });

    await clearOutstandingCountRequests(store.id, managerId);
    const request = await createCountRequest({
      actorId: managerId,
      dueDate: torontoToday(),
      scope: 'DEPARTMENTS',
      departments: ['PANTRY'],
      assignedStaffIds: [clerk.id],
    });

    const [first, second] = await Promise.all([
      startCountFromRequest({ actorId: managerId, requestId: request.id }),
      startCountFromRequest({ actorId: managerId, requestId: request.id }),
    ]);
    assert.equal(second.id, first.id);

    const count = await prisma.countSession.count({
      where: { countRequestId: request.id, status: 'DRAFT' },
    });
    assert.equal(count, 1);
  });

  await t.test('blocks future due dates', async () => {
    const store = await ensureCountSessionsFixtureStore();
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const managerId = `start-future-${stamp}`;

    t.after(async () => {
      await prisma.countRequest
        .deleteMany({ where: { storeId: store.id, createdBy: managerId } })
        .catch(() => undefined);
    });

    await clearOutstandingCountRequests(store.id, managerId);
    const futureDue = addCalendarDays(torontoToday(), 2);
    const request = await createCountRequest({
      actorId: managerId,
      dueDate: futureDue,
      scope: 'DEPARTMENTS',
      departments: ['BAKERY'],
    });

    await assert.rejects(
      () => startCountFromRequest({ actorId: managerId, requestId: request.id }),
      (err: unknown) => {
        assert.ok(err instanceof InventoryLedgerError);
        assert.equal(err.code, 'COUNT_REQUEST_DATE');
        return true;
      }
    );
  });

  await t.test('requires department for whole-store requests', async () => {
    const store = await ensureCountSessionsFixtureStore();
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const managerId = `start-store-${stamp}`;

    t.after(async () => {
      setManagerStaffTestAuth(null);
      await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
      await prisma.countRequest
        .deleteMany({ where: { storeId: store.id, createdBy: managerId } })
        .catch(() => undefined);
    });

    await clearOutstandingCountRequests(store.id, managerId);
    const request = await createCountRequest({
      actorId: managerId,
      dueDate: torontoToday(),
      scope: 'STORE',
    });

    await assert.rejects(
      () => startCountFromRequest({ actorId: managerId, requestId: request.id }),
      (err: unknown) => {
        assert.ok(err instanceof InventoryLedgerError);
        assert.equal(err.code, 'COUNT_REQUEST_SCOPE');
        return true;
      }
    );

    setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
    const routeMissingDept = await readJsonResponse(
      await startCountRequestRoute(
        new NextRequest('http://localhost/api/count-requests/x/start', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }),
        { params: Promise.resolve({ id: request.id }) }
      )
    );
    assert.equal(routeMissingDept.status, 400);

    const session = await startCountFromRequest({
      actorId: managerId,
      requestId: request.id,
      scopeDepartment: 'DELI_KITCHEN',
    });
    assert.equal(session.scopeDepartment, 'DELI_KITCHEN');

    const linked = await prisma.countSession.findUnique({
      where: { id: session.id },
      select: { countRequestId: true },
    });
    assert.equal(linked?.countRequestId, request.id);
  });

  await t.test('copies request assignees onto new session', async () => {
    const store = await ensureCountSessionsFixtureStore();
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const managerId = `start-assign-${stamp}`;
    const clerk = await createClerk(`b-${stamp}`);

    t.after(async () => {
      await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
      await prisma.countRequest
        .deleteMany({ where: { storeId: store.id, createdBy: managerId } })
        .catch(() => undefined);
      await prisma.user.delete({ where: { id: clerk.id } }).catch(() => undefined);
    });

    await clearOutstandingCountRequests(store.id, managerId);
    const request = await createCountRequest({
      actorId: managerId,
      dueDate: torontoToday(),
      scope: 'DEPARTMENTS',
      departments: ['BEER_ALCOHOL'],
      assignedStaffIds: [clerk.id],
    });

    const session = await startCountFromRequest({ actorId: managerId, requestId: request.id });
    assert.deepEqual(session.assignedStaffIds, [clerk.id]);
  });
});