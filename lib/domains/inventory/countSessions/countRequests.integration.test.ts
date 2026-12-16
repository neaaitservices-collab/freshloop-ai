import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { GET as getCycleDue } from '@/app/api/count-sessions/cycle-due/route';
import { POST as postCountRequest, GET as listCountRequestsRoute } from '@/app/api/count-requests/route';
import { POST as cancelCountRequestRoute } from '@/app/api/count-requests/[id]/cancel/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  createCountSession,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { loadCycleCountDue } from '@/lib/domains/inventory/countSessions/cycleCountDue';
import { addCalendarDays, torontoToday } from '@/lib/domains/stats/storeTime';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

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

function postRequest(body: Record<string, unknown>) {
  return postCountRequest(
    new NextRequest('http://localhost/api/count-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

test('count request API validation and permissions', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const staffId = `mgr-req-${Date.now()}`;
  const existingStore = await prisma.store.findFirst({ orderBy: { createdAt: 'asc' } });
  let createdStoreId: string | null = null;
  if (!existingStore) {
    const created = await prisma.store.create({
      data: { slug: `count-req-store-${staffId}`, name: 'Count request test store' },
    });
    createdStoreId = created.id;
  }

  t.after(() => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
  });
  t.after(async () => {
    if (createdStoreId) {
      await prisma.store.delete({ where: { id: createdStoreId } }).catch(() => undefined);
    }
  });

  setManagerStaffTestAuth(async () => user('FLOOR_STAFF', 'floor-1'));
  const forbidden = await readJsonResponse(await postRequest({ dueDate: torontoToday(), scope: 'STORE' }));
  assert.equal(forbidden.status, 403);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const past = await readJsonResponse(
    await postRequest({ dueDate: addCalendarDays(torontoToday(), -1), scope: 'STORE' })
  );
  assert.equal(past.status, 400);

  const invalidDate = await readJsonResponse(
    await postRequest({ dueDate: '2026-13-40', scope: 'STORE' })
  );
  assert.equal(invalidDate.status, 400);

  const emptyDepts = await readJsonResponse(
    await postRequest({ dueDate: torontoToday(), scope: 'DEPARTMENTS', departments: [] })
  );
  assert.equal(emptyDepts.status, 400);

  const unknownKey = await readJsonResponse(
    await postRequest({ dueDate: torontoToday(), scope: 'STORE', extra: true })
  );
  assert.equal(unknownKey.status, 400);

  const created = await readJsonResponse(
    await postRequest({ dueDate: torontoToday(), scope: 'STORE', note: 'Quarter close' })
  );
  assert.equal(created.status, 200);
  const requestId = (created.body.request as { id: string }).id;

  const listed = await readJsonResponse(await listCountRequestsRoute());
  assert.equal(listed.status, 200);
  const rows = listed.body.requests as Array<{ id: string }>;
  assert.ok(rows.some((row) => row.id === requestId));

  const cancelled = await readJsonResponse(
    await cancelCountRequestRoute(
      new NextRequest('http://localhost', { method: 'POST' }),
      { params: Promise.resolve({ id: requestId }) }
    )
  );
  assert.equal(cancelled.status, 200);

  t.after(async () => {
    await prisma.countRequest.deleteMany({ where: { id: requestId } }).catch(() => undefined);
  });
});

test('due fiscal request appears in cycle due and clears on approve', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let store = await prisma.store.findFirst({ orderBy: { createdAt: 'asc' } });
  if (!store) {
    store = await prisma.store.create({
      data: { slug: `fiscal-count-${stamp}`, name: `Fiscal count store ${stamp}` },
    });
  }
  const product = await prisma.product.create({
    data: {
      name: `Fiscal sku ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });
  const staffId = `mgr-fiscal-${stamp}`;

  const oldLast = new Date('2026-01-01T05:00:00.000Z');
  const existingSetting = await prisma.storeSetting.findFirst({ orderBy: { updatedAt: 'desc' } });
  if (existingSetting) {
    await prisma.storeSetting.update({
      where: { id: existingSetting.id },
      data: {
        lastWeeklyCycleCountAt: new Date(),
        lastMonthlyFullCountAt: new Date(),
        weeklyCycleCountEnabled: true,
        monthlyFullCountEnabled: true,
      },
    });
  }

  t.after(async () => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'COUNT-APPROVE-' } } }).catch(() => undefined);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId: store.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    if (existingSetting) {
      await prisma.storeSetting
        .update({
          where: { id: existingSetting.id },
          data: { lastWeeklyCycleCountAt: oldLast, lastMonthlyFullCountAt: oldLast },
        })
        .catch(() => undefined);
    }
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 8,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const futureDue = addCalendarDays(torontoToday(), 3);
  const future = await readJsonResponse(
    await postRequest({ dueDate: futureDue, scope: 'DEPARTMENTS', departments: ['PRODUCE'] })
  );
  assert.equal(future.status, 200);
  const futureId = (future.body.request as { id: string }).id;

  setOperationalStaffTestAuth(async () => user('FLOOR_STAFF', staffId));
  const dueBeforeFuture = await readJsonResponse(await getCycleDue());
  assert.equal(dueBeforeFuture.status, 200);
  const labelBefore = (dueBeforeFuture.body.due as { label?: string }).label ?? '';
  assert.equal(labelBefore.includes('PRODUCE'), false);

  await prisma.countRequest.update({
    where: { id: futureId },
    data: { dueDate: new Date(`${torontoToday()}T12:00:00.000Z`) },
  });

  const dueNow = await loadCycleCountDue();
  assert.equal(dueNow.fiscalDue, true);
  assert.match(dueNow.label, /fiscal count — PRODUCE/);
  assert.equal(dueNow.weeklyDue, false);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const session = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
    scopeDepartment: 'PRODUCE',
  });
  const linked = await prisma.countSession.findUnique({
    where: { id: session.id },
    select: { countRequestId: true },
  });
  assert.equal(linked?.countRequestId, futureId);

  const cancelStarted = await readJsonResponse(
    await cancelCountRequestRoute(new NextRequest('http://localhost', { method: 'POST' }), {
      params: Promise.resolve({ id: futureId }),
    })
  );
  assert.equal(cancelStarted.status, 409);

  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 8,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId });

  const dueAfter = await loadCycleCountDue();
  assert.equal(dueAfter.fiscalDue, false);
  const requestRow = await prisma.countRequest.findUnique({ where: { id: futureId } });
  assert.equal(requestRow?.status, 'COMPLETED');
});