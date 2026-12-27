import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { Department, InventoryLocation, TransactionType } from '@prisma/client';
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
import {
  createCountRequest,
  departmentWideCoverageDepartment,
  listDueFiscalCountRequests,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { loadCycleCountDue } from '@/lib/domains/inventory/countSessions/cycleCountDue';
import { fiscalCountRequestDue } from '@/lib/domains/inventory/countSessions/fiscalCountDue';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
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

async function upsertCycleCountFreshNow() {
  const now = new Date();
  const existing = await prisma.storeSetting.findFirst({ orderBy: { updatedAt: 'desc' } });
  if (existing) {
    await prisma.storeSetting.update({
      where: { id: existing.id },
      data: { lastWeeklyCycleCountAt: now },
    });
    return existing.id;
  }
  const created = await prisma.storeSetting.create({
    data: { lastWeeklyCycleCountAt: now, lastMonthlyFullCountAt: now },
  });
  return created.id;
}

async function ensureStoreRow() {
  return ensureCountSessionsFixtureStore();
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

async function requiredActiveDepartments(): Promise<Department[]> {
  const rows = await prisma.product.findMany({
    where: { catalogActive: true, mergedIntoId: null },
    distinct: ['department'],
    select: { department: true },
    orderBy: { department: 'asc' },
  });
  return rows.map((row) => row.department);
}

async function approvedDepartmentWideDepartments(requestId: string): Promise<Department[]> {
  const sessions = await prisma.countSession.findMany({
    where: { countRequestId: requestId, status: 'APPROVED' },
    select: { scopeDepartment: true, scopeLocation: true },
  });
  const departments: Department[] = [];
  for (const session of sessions) {
    const department = departmentWideCoverageDepartment(session);
    if (department) departments.push(department);
  }
  return departments;
}

async function activeProductIdForDepartment(department: Department): Promise<string | null> {
  const row = await prisma.product.findFirst({
    where: { department, catalogActive: true, mergedIntoId: null },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
  });
  return row?.id ?? null;
}

async function ensureActiveProductForDepartment(input: {
  department: Department;
  staffId: string;
  stamp: string;
  extraProductIds: string[];
}): Promise<string> {
  const existing = await activeProductIdForDepartment(input.department);
  if (existing) return existing;
  const created = await prisma.product.create({
    data: {
      name: `Coverage ${input.department} ${input.stamp}`,
      department: input.department,
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  input.extraProductIds.push(created.id);
  await prisma.inventoryTransaction.create({
    data: {
      productId: created.id,
      staffId: input.staffId,
      qtyChange: 1,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-cover-${input.department}-${input.stamp}`,
    },
  });
  return created.id;
}

async function approveSessionWithOneLine(input: {
  sessionId: string;
  actorId: string;
  productId: string;
  location: InventoryLocation;
}) {
  await upsertCountLine({
    sessionId: input.sessionId,
    actorId: input.actorId,
    productId: input.productId,
    location: input.location,
    quantity: 1,
    unit: 'units',
  });
  await submitCountSession({ sessionId: input.sessionId, actorId: input.actorId });
  await approveCountSession({ sessionId: input.sessionId, actorId: input.actorId, actorRole: 'ADMIN' });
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

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  const staffId = `mgr-req-${Date.now()}`;
  await ensureCountSessionsFixtureStore();

  t.after(() => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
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
    await postRequest({
      dueDate: addCalendarDays(torontoToday(), 3),
      scope: 'STORE',
      note: 'Quarter close',
    })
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

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await ensureStoreRow();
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
        weeklyCycleCountEnabled: true,
        monthlyFullCountEnabled: true,
      },
    });
  }

  t.after(async () => {
    setManagerStaffTestAuth(null);
    setOperationalStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest
      .deleteMany({ where: { storeId: store.id, createdBy: staffId } })
      .catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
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

  await clearOutstandingCountRequests(store.id, staffId);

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

  await upsertCycleCountFreshNow();

  const dueNow = await loadCycleCountDue();
  assert.equal(dueNow.fiscalDue, true);
  assert.match(dueNow.label, /fiscal count — PRODUCE/);
  assert.equal(dueNow.weeklyDue, false);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const session = await createCountSession({
    actorId: staffId,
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
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });

  const dueAfter = await loadCycleCountDue();
  assert.equal(dueAfter.fiscalDue, false);
  const requestRow = await prisma.countRequest.findUnique({ where: { id: futureId } });
  assert.equal(requestRow?.status, 'COMPLETED');
});

test('count request due date round-trips and due logic uses stored calendar day', { skip: !hasCiDb }, async (t) => {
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

  await ensureStoreRow();
  const staffId = `date-roundtrip-${Date.now()}`;
  const dueYmd = torontoToday();
  assert.ok(dueYmd >= torontoToday());

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(() => setManagerStaffTestAuth(null));

  const created = await createCountRequest({
    actorId: staffId,
    dueDate: dueYmd,
    scope: 'STORE',
  });
  assert.equal(created.dueDate, dueYmd);
  assert.equal(fiscalCountRequestDue(dueYmd, dueYmd, 'OPEN'), true);
  assert.equal(fiscalCountRequestDue(dueYmd, addCalendarDays(dueYmd, -1), 'OPEN'), false);

  const storeId = await callerStoreId(prisma);
  const dueRows = await listDueFiscalCountRequests(storeId, dueYmd);
  assert.ok(dueRows.some((row) => row.id === created.id && row.dueDateYmd === dueYmd));

  t.after(async () => {
    await prisma.countRequest.deleteMany({ where: { id: created.id } }).catch(() => undefined);
  });
});

test('STORE fiscal request completes per active department-wide sessions', { skip: !hasCiDb }, async (t) => {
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

  const store = await ensureStoreRow();
  const stamp = `${Date.now()}`;
  const staffId = `store-depts-${stamp}`;
  const produceSku = await prisma.product.create({
    data: {
      name: `Store produce ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const dairySku = await prisma.product.create({
    data: {
      name: `Store dairy ${stamp}`,
      department: 'DAIRY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const extraProductIds: string[] = [];
  for (const [productId, ref] of [
    [produceSku.id, `P-${stamp}`],
    [dairySku.id, `D-${stamp}`],
  ] as const) {
    await prisma.inventoryTransaction.create({
      data: {
        productId,
        staffId,
        qtyChange: 3,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Main_Storage,
        unitCostAtTime: 1,
        referenceId: `RCV-${ref}`,
      },
    });
  }

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    const ownedProductIds = [produceSku.id, dairySku.id, ...extraProductIds];
    await prisma.countLine
      .deleteMany({ where: { productId: { in: ownedProductIds } } })
      .catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId: store.id, createdBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot
      .deleteMany({ where: { productId: { in: ownedProductIds } } })
      .catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: ownedProductIds } },
    }).catch(() => undefined);
    await prisma.product
      .deleteMany({ where: { id: { in: ownedProductIds } } })
      .catch(() => undefined);
  });

  await clearOutstandingCountRequests(store.id, staffId);

  const storeRequest = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'STORE',
  });

  const produceDeptSession = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
  });
  await approveSessionWithOneLine({
    sessionId: produceDeptSession.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
  });

  const requiredAfterFirst = await requiredActiveDepartments();
  assert.ok(requiredAfterFirst.includes('PRODUCE'));
  let row = await prisma.countRequest.findUnique({ where: { id: storeRequest.id } });
  assert.equal(row?.status, 'STARTED');

  const locationOnly = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
    scopeDepartment: 'DAIRY',
  });
  await approveSessionWithOneLine({
    sessionId: locationOnly.id,
    actorId: staffId,
    productId: dairySku.id,
    location: InventoryLocation.Main_Storage,
  });
  row = await prisma.countRequest.findUnique({ where: { id: storeRequest.id } });
  assert.equal(row?.status, 'STARTED');

  for (let pass = 0; pass < 4; pass += 1) {
    const requiredToCover = await requiredActiveDepartments();
    const covered = new Set(await approvedDepartmentWideDepartments(storeRequest.id));
    let approvedNew = false;
    for (const department of requiredToCover) {
      if (covered.has(department)) continue;
      const productId =
        department === 'PRODUCE'
          ? produceSku.id
          : department === 'DAIRY'
            ? dairySku.id
            : await ensureActiveProductForDepartment({
                department,
                staffId,
                stamp,
                extraProductIds,
              });
      const deptSession = await createCountSession({
        actorId: staffId,
        scopeDepartment: department,
      });
      await approveSessionWithOneLine({
        sessionId: deptSession.id,
        actorId: staffId,
        productId,
        location: InventoryLocation.Main_Storage,
      });
      approvedNew = true;
    }
    row = await prisma.countRequest.findUnique({ where: { id: storeRequest.id } });
    if (row?.status === 'COMPLETED') break;
    if (!approvedNew) break;
  }
  assert.equal(row?.status, 'COMPLETED');
});

test('DEPARTMENTS fiscal request waits for department-wide approved sessions', { skip: !hasCiDb }, async (t) => {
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

  const store = await ensureStoreRow();
  const stamp = `${Date.now()}`;
  const staffId = `dept-pair-${stamp}`;
  const produceSku = await prisma.product.create({
    data: {
      name: `Produce ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const dairySku = await prisma.product.create({
    data: {
      name: `Dairy ${stamp}`,
      department: 'DAIRY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  for (const [productId, ref] of [
    [produceSku.id, `P-${stamp}`],
    [dairySku.id, `D-${stamp}`],
  ] as const) {
    await prisma.inventoryTransaction.create({
      data: {
        productId,
        staffId,
        qtyChange: 4,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Main_Storage,
        unitCostAtTime: 1,
        referenceId: `RCV-${ref}`,
      },
    });
  }

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    await prisma.countLine
      .deleteMany({
        where: { productId: { in: [produceSku.id, dairySku.id] } },
      })
      .catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest
      .deleteMany({ where: { storeId: store.id, createdBy: staffId } })
      .catch(() => undefined);
    await prisma.inventoryLot
      .deleteMany({ where: { productId: { in: [produceSku.id, dairySku.id] } } })
      .catch(() => undefined);
    await prisma.inventoryTransaction
      .deleteMany({
        where: { productId: { in: [produceSku.id, dairySku.id] } },
      })
      .catch(() => undefined);
    await prisma.product
      .deleteMany({ where: { id: { in: [produceSku.id, dairySku.id] } } })
      .catch(() => undefined);
  });

  const request = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'DEPARTMENTS',
    departments: ['PRODUCE', 'DAIRY'],
  });

  const produceLocationOnly = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
    scopeLocation: InventoryLocation.Main_Storage,
  });
  await approveSessionWithOneLine({
    sessionId: produceLocationOnly.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
  });
  let row = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(row?.status, 'STARTED');

  const produceDeptWide = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
  });
  await approveSessionWithOneLine({
    sessionId: produceDeptWide.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
  });
  row = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(row?.status, 'STARTED');

  const dairySession = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'DAIRY',
  });
  await approveSessionWithOneLine({
    sessionId: dairySession.id,
    actorId: staffId,
    productId: dairySku.id,
    location: InventoryLocation.Main_Storage,
  });
  row = await prisma.countRequest.findUnique({ where: { id: request.id } });
  assert.equal(row?.status, 'COMPLETED');
});

test('STORE fiscal request stays open after location-only session without department', {
  skip: !hasCiDb,
}, async (t) => {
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

  const store = await ensureStoreRow();
  const stamp = `${Date.now()}`;
  const staffId = `store-loc-only-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Loc only ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId: store.id, createdBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await clearOutstandingCountRequests(store.id, staffId);

  const storeRequest = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'STORE',
  });

  const locationOnly = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
  });
  assert.equal(locationOnly.scopeLocation, InventoryLocation.Main_Storage);
  assert.equal(locationOnly.scopeDepartment, null);

  await approveSessionWithOneLine({
    sessionId: locationOnly.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
  });
  const row = await prisma.countRequest.findUnique({ where: { id: storeRequest.id } });
  assert.equal(row?.status, 'STARTED');
});