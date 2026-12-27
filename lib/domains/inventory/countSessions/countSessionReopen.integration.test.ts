import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation } from '@prisma/client';
import { PATCH as patchCountSession } from '@/app/api/count-sessions/[id]/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import { assignCountSessionStaff } from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { reopenCountSession } from '@/lib/domains/inventory/countSessions/countSessionReopen';
import {
  createCountSession,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import {
  deleteCountApproveIdempotencyForSessionIds,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function createStaff(input: {
  stamp: string;
  suffix: string;
  role: 'RECEIVING_CLERK' | 'FLOOR_STAFF' | 'STORE_MANAGER' | 'DELI_CHEF';
}) {
  return prisma.user.create({
    data: {
      name: `Reopen ${input.suffix} ${input.stamp}`,
      email: `reopen-${input.suffix}-${input.stamp}@freshloop.test`,
      position: 'Staff',
      role: input.role,
      passwordHash: 'hash',
      deactivatedAt: null,
    },
  });
}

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

test('manager PATCH reopen on submitted count restores draft and keeps lines and assignments', {
  skip: !hasCiDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const managerId = `reopen-mgr-${stamp}`;
  const clerk = await createStaff({ stamp, suffix: 'clerk', role: 'RECEIVING_CLERK' });
  const product = await prisma.product.create({
    data: {
      name: `Reopen sku ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;
  let lineId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: clerk.id } }).catch(() => undefined);
  });

  const session = await createCountSession({ actorId: managerId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  await assignCountSessionStaff({
    sessionId: session.id,
    assignedStaffIds: [clerk.id],
  });
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: managerId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 4,
    unit: 'units',
  });
  lineId = line.id;
  await submitCountSession({ sessionId: session.id, actorId: managerId });

  const routeParams = { params: Promise.resolve({ id: sessionId }) };
  const patchRes = await readJsonResponse(
    await patchCountSession(
      new NextRequest(`http://localhost/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'reopen' }),
      }),
      routeParams
    )
  );
  assert.equal(patchRes.status, 200);
  const sessionPayload = patchRes.body.session as {
    status: string;
    submittedBy: string | null;
    submittedAt: string | null;
    assignedStaffIds: string[];
    lineCount: number;
  };
  assert.equal(patchRes.body.success, true);
  assert.equal(sessionPayload.status, 'DRAFT');
  assert.equal(sessionPayload.submittedBy, null);
  assert.equal(sessionPayload.submittedAt, null);
  assert.deepEqual(sessionPayload.assignedStaffIds, [clerk.id]);
  assert.equal(sessionPayload.lineCount, 1);

  const row = await prisma.countSession.findUniqueOrThrow({
    where: { id: sessionId },
    include: { lines: true },
  });
  assert.equal(row.status, 'DRAFT');
  assert.equal(row.submittedBy, null);
  assert.equal(row.submittedAt, null);
  assert.deepEqual(row.assignedStaffIds, [clerk.id]);
  assert.equal(row.lines.length, 1);
  assert.equal(row.lines[0]?.id, lineId);
});

test('non-manager PATCH reopen returns 403 and leaves session submitted', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `reopen-forbid-mgr-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Reopen forbid ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
  const session = await createCountSession({ actorId: managerId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  await upsertCountLine({
    sessionId: session.id,
    actorId: managerId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 2,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: managerId });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  const routeParams = { params: Promise.resolve({ id: sessionId }) };
  for (const role of ['RECEIVING_CLERK', 'FLOOR_STAFF'] as const) {
    setManagerStaffTestAuth(async () => user(role, `${role}-${stamp}`));
    const patchRes = await readJsonResponse(
      await patchCountSession(
        new NextRequest(`http://localhost/api/count-sessions/${sessionId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'reopen' }),
        }),
        routeParams
      )
    );
    assert.equal(patchRes.status, 403, role);
  }

  const stillSubmitted = await prisma.countSession.findUniqueOrThrow({ where: { id: sessionId } });
  assert.equal(stillSubmitted.status, 'SUBMITTED');
});

test('manager reopen on draft or approved session returns 409', { skip: !hasCiDb }, async (t) => {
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

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `reopen-status-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Reopen status ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  let draftSessionId: string | null = null;
  let approvedSessionId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const ids = [draftSessionId, approvedSessionId].filter((id): id is string => Boolean(id));
    if (ids.length > 0) {
      await deleteCountApproveIdempotencyForSessionIds(ids);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  const draftSession = await createCountSession({ actorId: managerId, scopeDepartment: 'GROCERY' });
  draftSessionId = draftSession.id;

  const approvedSession = await createCountSession({ actorId: managerId, scopeDepartment: 'GROCERY' });
  approvedSessionId = approvedSession.id;
  const line = await upsertCountLine({
    sessionId: approvedSession.id,
    actorId: managerId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 1,
    unit: 'units',
  });
  await submitCountSession({ sessionId: approvedSession.id, actorId: managerId });
  await approveCountSession({ sessionId: approvedSession.id, actorId: managerId, actorRole: 'ADMIN' });

  const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });

  for (const id of [draftSessionId, approvedSessionId]) {
    const patchRes = await readJsonResponse(
      await patchCountSession(
        new NextRequest(`http://localhost/api/count-sessions/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'reopen' }),
        }),
        routeParams(id)
      )
    );
    assert.equal(patchRes.status, 409);
  }

  assert.ok(line.id);
  await assert.rejects(
    () => reopenCountSession({ sessionId: draftSessionId!, actorId: managerId }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_STATUS');
      assert.equal(error.statusCode, 409);
      return true;
    }
  );
});

test('after reopen assigned staff can update a line and resubmit', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `reopen-resubmit-mgr-${stamp}`;
  const clerk = await createStaff({ stamp, suffix: 'resubmit-clerk', role: 'RECEIVING_CLERK' });
  const product = await prisma.product.create({
    data: {
      name: `Reopen resubmit ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: clerk.id } }).catch(() => undefined);
  });

  const session = await createCountSession({ actorId: managerId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  await assignCountSessionStaff({ sessionId: session.id, assignedStaffIds: [clerk.id] });
  await upsertCountLine({
    sessionId: session.id,
    actorId: managerId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 3,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: managerId });

  await reopenCountSession({ sessionId: session.id, actorId: managerId });

  const updated = await upsertCountLine({
    sessionId: session.id,
    actorId: clerk.id,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 5,
    unit: 'units',
  });
  assert.equal(updated.countedQty, 5);

  const resubmitted = await submitCountSession({ sessionId: session.id, actorId: clerk.id });
  assert.equal(resubmitted.status, 'SUBMITTED');
  assert.equal(resubmitted.submittedBy, clerk.id);
  assert.ok(resubmitted.submittedAt);
});