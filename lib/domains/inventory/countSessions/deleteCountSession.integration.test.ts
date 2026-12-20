import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation } from '@prisma/client';
import { DELETE as deleteCountSessionRoute } from '@/app/api/count-sessions/[id]/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  linkCountSessionToRequest,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { deleteCountSession } from '@/lib/domains/inventory/countSessions/countSessions';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';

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

async function cleanupSessionsAndRequests(sessionIds: string[], requestIds: string[]) {
  if (sessionIds.length > 0) {
    await prisma.countLine.deleteMany({ where: { sessionId: { in: sessionIds } } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { id: { in: sessionIds } } }).catch(() => undefined);
  }
  if (requestIds.length > 0) {
    await prisma.countSession
      .updateMany({
        where: { countRequestId: { in: requestIds } },
        data: { countRequestId: null },
      })
      .catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { id: { in: requestIds } } }).catch(() => undefined);
  }
}

test('deleteCountSession removes draft session and cascades count lines', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-draft-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const product = await prisma.product.create({
    data: {
      name: `Delete count scratch ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  const session = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'DRAFT',
      startedBy: staffId,
    },
  });

  await prisma.countLine.createMany({
    data: [
      {
        sessionId: session.id,
        productId: product.id,
        location: InventoryLocation.Main_Storage,
        countedQty: 1,
        unit: 'units',
        countedBy: staffId,
        unitCostAtCount: 1,
      },
      {
        sessionId: session.id,
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        countedQty: 2,
        unit: 'units',
        countedBy: staffId,
        unitCostAtCount: 1,
      },
    ],
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([session.id], []);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await deleteCountSession({ sessionId: session.id, actorId: staffId });

  assert.equal(await prisma.countSession.findUnique({ where: { id: session.id } }), null);
  assert.equal(await prisma.countLine.count({ where: { sessionId: session.id } }), 0);
});

test('deleteCountSession rejects submitted session', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-submitted-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const session = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'SUBMITTED',
      startedBy: staffId,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([session.id], []);
  });

  await assert.rejects(
    () => deleteCountSession({ sessionId: session.id, actorId: staffId }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_STATUS');
      assert.equal(error.statusCode, 409);
      return true;
    }
  );
  assert.ok(await prisma.countSession.findUnique({ where: { id: session.id } }));
});

test('deleteCountSession rejects approved session', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-approved-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const session = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'APPROVED',
      startedBy: staffId,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([session.id], []);
  });

  await assert.rejects(
    () => deleteCountSession({ sessionId: session.id, actorId: staffId }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_STATUS');
      assert.equal(error.statusCode, 409);
      return true;
    }
  );
  assert.ok(await prisma.countSession.findUnique({ where: { id: session.id } }));
});

test('deleteCountSession rejects unknown session id', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const staffId = `del-missing-${Date.now()}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  t.after(() => {
    setManagerStaffTestAuth(null);
  });

  await assert.rejects(
    () => deleteCountSession({ sessionId: `missing-${staffId}`, actorId: staffId }),
    (error: unknown) => {
      assert.ok(error instanceof InventoryLedgerError);
      assert.equal(error.code, 'COUNT_SESSION_NOT_FOUND');
      assert.equal(error.statusCode, 404);
      return true;
    }
  );
});

test('deleteCountSession unlinks store request and reverts STARTED to OPEN', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-unlink-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const request = await prisma.countRequest.create({
    data: {
      storeId: store.id,
      dueDate: new Date(`${torontoToday()}T12:00:00.000Z`),
      scope: 'STORE',
      departments: [],
      status: 'OPEN',
      createdBy: staffId,
    },
  });

  const session = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'DRAFT',
      startedBy: staffId,
    },
  });

  await prisma.$transaction(async (tx) => {
    await linkCountSessionToRequest(tx, {
      sessionId: session.id,
      requestId: request.id,
      scope: 'STORE',
    });
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([session.id], [request.id]);
  });

  await deleteCountSession({ sessionId: session.id, actorId: staffId });

  const refreshed = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(refreshed?.countSessionId, null);
  assert.equal(refreshed?.status, 'OPEN');
});

test('deleteCountSession keeps STARTED when another session stays linked', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-multi-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const request = await prisma.countRequest.create({
    data: {
      storeId: store.id,
      dueDate: new Date(`${torontoToday()}T12:00:00.000Z`),
      scope: 'STORE',
      departments: [],
      status: 'OPEN',
      createdBy: staffId,
    },
  });

  const sessionA = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'DRAFT',
      startedBy: staffId,
    },
  });
  const sessionB = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Retail_Floor,
      status: 'DRAFT',
      startedBy: staffId,
    },
  });

  await prisma.$transaction(async (tx) => {
    await linkCountSessionToRequest(tx, {
      sessionId: sessionA.id,
      requestId: request.id,
      scope: 'STORE',
    });
    await linkCountSessionToRequest(tx, {
      sessionId: sessionB.id,
      requestId: request.id,
      scope: 'STORE',
    });
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([sessionA.id, sessionB.id], [request.id]);
  });

  await deleteCountSession({ sessionId: sessionA.id, actorId: staffId });

  const refreshed = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(refreshed?.status, 'STARTED');
  assert.equal(refreshed?.countSessionId, null);

  const survivor = await prisma.countSession.findUnique({ where: { id: sessionB.id } });
  assert.equal(survivor?.countRequestId, request.id);
});

test('deleteCountSession does not change completed count request', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const staffId = `del-terminal-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));

  const request = await prisma.countRequest.create({
    data: {
      storeId: store.id,
      dueDate: new Date(`${torontoToday()}T12:00:00.000Z`),
      scope: 'STORE',
      departments: [],
      status: 'COMPLETED',
      createdBy: staffId,
    },
  });

  const session = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'DRAFT',
      startedBy: staffId,
      countRequestId: request.id,
    },
  });
  await prisma.countRequest.update({
    where: { id: request.id },
    data: { countSessionId: session.id },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([session.id], [request.id]);
  });

  await deleteCountSession({ sessionId: session.id, actorId: staffId });

  const refreshed = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(refreshed?.status, 'COMPLETED');
  assert.equal(refreshed?.countSessionId, null);
});

test('DELETE /api/count-sessions/[id] allows draft and rejects submitted', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureCountSessionsFixtureStore();
  const actorDraft = `route-draft-${stamp}`;
  const actorSubmitted = `route-submitted-${stamp}`;

  const draft = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'DRAFT',
      startedBy: actorDraft,
    },
  });
  const submitted = await prisma.countSession.create({
    data: {
      storeId: store.id,
      scopeLocation: InventoryLocation.Main_Storage,
      status: 'SUBMITTED',
      startedBy: actorSubmitted,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await cleanupSessionsAndRequests([draft.id, submitted.id], []);
  });

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', actorDraft));
  const draftRes = await deleteCountSessionRoute(
    new NextRequest(`http://localhost/api/count-sessions/${draft.id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: draft.id }) }
  );
  const draftJson = await readJsonResponse(draftRes);
  assert.equal(draftJson.status, 200);
  assert.equal(draftJson.body.success, true);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', actorSubmitted));
  const submittedRes = await deleteCountSessionRoute(
    new NextRequest(`http://localhost/api/count-sessions/${submitted.id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: submitted.id }) }
  );
  const submittedJson = await readJsonResponse(submittedRes);
  assert.equal(submittedJson.status, 409);
  assert.ok(await prisma.countSession.findUnique({ where: { id: submitted.id } }));
});