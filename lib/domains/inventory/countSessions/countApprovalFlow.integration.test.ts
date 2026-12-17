import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { Department, InventoryLocation, TransactionType } from '@prisma/client';
import { PATCH as patchCountSession } from '@/app/api/count-sessions/[id]/route';
import { GET as getCountSessionReviewRoute } from '@/app/api/count-sessions/[id]/review/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  createCountSession,
  getCountSessionReview,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import {
  createCountRequest,
  departmentWideCoverageDepartment,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import { deleteCountApproveIdempotencyForSessionIds } from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { ROLES, type RoleName } from '@/lib/utils/roles';

const COUNT_APPROVAL_FLOW_FIXTURE_SLUG = 'freshloop-ci-count-approval-flow-fixture';
const FIXTURE_CREATED_AT = new Date(0);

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

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 'P2002'
  );
}

async function ensureCountApprovalFlowFixtureStore() {
  try {
    return await prisma.store.upsert({
      where: { slug: COUNT_APPROVAL_FLOW_FIXTURE_SLUG },
      update: {},
      create: {
        slug: COUNT_APPROVAL_FLOW_FIXTURE_SLUG,
        name: 'CI count approval flow fixture store',
        createdAt: FIXTURE_CREATED_AT,
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const found = await prisma.store.findUnique({ where: { slug: COUNT_APPROVAL_FLOW_FIXTURE_SLUG } });
    if (!found) throw error;
    return found;
  }
}

async function bindSessionToCountRequest(sessionId: string, requestId: string): Promise<void> {
  await prisma.countSession.update({
    where: { id: sessionId },
    data: { countRequestId: requestId },
  });
  const request = await prisma.countRequest.findUnique({
    where: { id: requestId },
    select: { status: true },
  });
  if (request?.status === 'OPEN') {
    await prisma.countRequest.update({
      where: { id: requestId },
      data: { status: 'STARTED' },
    });
  }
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

test('department-wide approve posts count loss and sets on hand to counted qty', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `approve-flow-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Gala apples ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;
  let lineId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 80,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  const session = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
  });
  sessionId = session.id;

  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 75,
    unit: 'units',
  });
  lineId = line.id;

  await submitCountSession({ sessionId: session.id, actorId: staffId });
  const beforeLossRows = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      referenceId: `COUNT-LINE-${lineId}`,
    },
  });
  assert.equal(beforeLossRows, 0);

  const result = await approveCountSession({ sessionId: session.id, actorId: staffId });
  assert.equal(result.idempotent, false);

  const onHand = await getCurrentStock(product.id, InventoryLocation.Main_Storage);
  assert.equal(onHand, 75);

  const lossRows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      referenceId: `COUNT-LINE-${lineId}`,
    },
    select: { transactionType: true },
  });
  assert.ok(lossRows.some((row) => row.transactionType === TransactionType.COUNT_LOSS));
});

test('second approve is idempotent and posts no additional count ledger rows', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `approve-idem-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Idempotent sku ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Retail_Floor,
    quantity: 3,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId });

  const countBefore = await prisma.inventoryTransaction.count({
    where: { referenceId: `COUNT-LINE-${line.id}` },
  });
  assert.ok(countBefore > 0);

  const second = await approveCountSession({ sessionId: session.id, actorId: staffId });
  assert.equal(second.idempotent, true);

  const countAfter = await prisma.inventoryTransaction.count({
    where: { referenceId: `COUNT-LINE-${line.id}` },
  });
  assert.equal(countAfter, countBefore);
});

test('non-managers receive 403 on approve PATCH and review GET', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `mgr-http-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Perm sku ${stamp}`,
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
    quantity: 1,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: managerId });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  const routeParams = { params: Promise.resolve({ id: sessionId! }) };
  const clerkRoles: RoleName[] = ['FLOOR_STAFF', 'RECEIVING_CLERK', 'DELI_CHEF'];

  for (const role of clerkRoles) {
    setManagerStaffTestAuth(async () => user(role, `${role}-${stamp}`));
    const patchRes = await readJsonResponse(
      await patchCountSession(
        new NextRequest(`http://localhost/api/count-sessions/${sessionId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'approve' }),
        }),
        routeParams
      )
    );
    assert.equal(patchRes.status, 403, role);

    const reviewRes = await readJsonResponse(
      await getCountSessionReviewRoute(
        new NextRequest(`http://localhost/api/count-sessions/${sessionId}/review`),
        routeParams
      )
    );
    assert.equal(reviewRes.status, 403, role);
  }

  for (const role of ROLES) {
    if (role === 'ADMIN' || role === 'STORE_MANAGER') continue;
    if (clerkRoles.includes(role)) continue;
    setManagerStaffTestAuth(async () => user(role, `${role}-extra-${stamp}`));
    const patchRes = await readJsonResponse(
      await patchCountSession(
        new NextRequest(`http://localhost/api/count-sessions/${sessionId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'approve' }),
        }),
        routeParams
      )
    );
    assert.equal(patchRes.status, 403, role);
  }
});

test('zero-variance line posts no count ledger rows', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const stamp = `${Date.now()}`;
  const staffId = `zero-var-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Zero var ${stamp}`,
      department: 'DAIRY',
      unitType: 'UNIT',
      standardCost: 2,
      retailPrice: 4,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;
  let lineId: string | null = null;

  setManagerStaffTestAuth(async () => user('ADMIN', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 2,
      referenceId: `RCV-${stamp}`,
    },
  });

  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'DAIRY' });
  sessionId = session.id;
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 10,
    unit: 'units',
  });
  lineId = line.id;
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId });

  const countRows = await prisma.inventoryTransaction.count({
    where: { referenceId: `COUNT-LINE-${lineId}` },
  });
  assert.equal(countRows, 0);
});

test('linked count requests complete after department-wide approval', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const storeId = await callerStoreId(prisma);
  const stamp = `${Date.now()}`;
  const staffId = `req-flow-${stamp}`;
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

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    await prisma.countLine
      .deleteMany({ where: { productId: { in: [produceSku.id, dairySku.id] } } })
      .catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId, createdBy: staffId } }).catch(() => undefined);
    await prisma.inventoryTransaction
      .deleteMany({ where: { productId: { in: [produceSku.id, dairySku.id] } } })
      .catch(() => undefined);
    await prisma.product
      .deleteMany({ where: { id: { in: [produceSku.id, dairySku.id] } } })
      .catch(() => undefined);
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

  await clearOutstandingCountRequests(storeId, staffId);

  const deptRequest = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'DEPARTMENTS',
    departments: ['PRODUCE', 'DAIRY'],
  });

  const locationOnly = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
    scopeLocation: InventoryLocation.Main_Storage,
  });
  await bindSessionToCountRequest(locationOnly.id, deptRequest.id);
  await upsertCountLine({
    sessionId: locationOnly.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
    quantity: 4,
    unit: 'units',
  });
  await submitCountSession({ sessionId: locationOnly.id, actorId: staffId });
  await approveCountSession({ sessionId: locationOnly.id, actorId: staffId });
  assert.equal(
    departmentWideCoverageDepartment({
      scopeDepartment: 'PRODUCE',
      scopeLocation: InventoryLocation.Main_Storage,
    }),
    null
  );

  let row = await prisma.countRequest.findUnique({ where: { id: deptRequest.id } });
  assert.equal(row?.status, 'STARTED');

  const produceWide = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
  });
  await bindSessionToCountRequest(produceWide.id, deptRequest.id);
  await upsertCountLine({
    sessionId: produceWide.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
    quantity: 4,
    unit: 'units',
  });
  await submitCountSession({ sessionId: produceWide.id, actorId: staffId });
  await approveCountSession({ sessionId: produceWide.id, actorId: staffId });
  row = await prisma.countRequest.findUnique({ where: { id: deptRequest.id } });
  assert.equal(row?.status, 'STARTED');

  const dairyWide = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'DAIRY',
  });
  await bindSessionToCountRequest(dairyWide.id, deptRequest.id);
  await upsertCountLine({
    sessionId: dairyWide.id,
    actorId: staffId,
    productId: dairySku.id,
    location: InventoryLocation.Main_Storage,
    quantity: 4,
    unit: 'units',
  });
  await submitCountSession({ sessionId: dairyWide.id, actorId: staffId });
  await approveCountSession({ sessionId: dairyWide.id, actorId: staffId });
  row = await prisma.countRequest.findUnique({ where: { id: deptRequest.id } });
  assert.equal(row?.status, 'COMPLETED');
});

test('STORE linked request stays STARTED until every active department is department-wide approved', {
  skip: !hasCiDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const storeId = await callerStoreId(prisma);
  const stamp = `${Date.now()}`;
  const staffId = `store-req-${stamp}`;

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

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const sessions = await prisma.countSession.findMany({
      where: { startedBy: staffId },
      select: { id: true },
    });
    await deleteCountApproveIdempotencyForSessionIds(sessions.map((row) => row.id));
    await prisma.countLine.deleteMany({ where: { productId: produceSku.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.countRequest.deleteMany({ where: { storeId, createdBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: produceSku.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: produceSku.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: produceSku.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: produceSku.id,
      staffId,
      qtyChange: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  await clearOutstandingCountRequests(storeId, staffId);
  const storeRequest = await createCountRequest({
    actorId: staffId,
    dueDate: torontoToday(),
    scope: 'STORE',
  });

  const required = await requiredActiveDepartments();
  assert.ok(required.length > 1, 'catalog needs multiple departments for STORE partial coverage');

  const produceWide = await createCountSession({
    actorId: staffId,
    scopeDepartment: 'PRODUCE',
  });
  await bindSessionToCountRequest(produceWide.id, storeRequest.id);
  await upsertCountLine({
    sessionId: produceWide.id,
    actorId: staffId,
    productId: produceSku.id,
    location: InventoryLocation.Main_Storage,
    quantity: 2,
    unit: 'units',
  });
  await submitCountSession({ sessionId: produceWide.id, actorId: staffId });
  await approveCountSession({ sessionId: produceWide.id, actorId: staffId });

  const row = await prisma.countRequest.findUnique({ where: { id: storeRequest.id } });
  assert.equal(row?.status, 'STARTED');
});

test('getCountSessionReview exposes variance units and dollars on submitted session', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountApprovalFlowFixtureStore();
  const stamp = `${Date.now()}`;
  const staffId = `review-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Review ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 2.5,
      retailPrice: 5,
      catalogActive: true,
    },
  });

  let sessionId: string | null = null;

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 20,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2.5,
      referenceId: `RCV-${stamp}`,
    },
  });

  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'PRODUCE' });
  sessionId = session.id;
  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Retail_Floor,
    quantity: 17,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });

  const review = await getCountSessionReview(session.id);
  assert.equal(review.session.status, 'SUBMITTED');
  assert.equal(review.lines.length, 1);
  const line = review.lines[0];
  assert.equal(line.varianceUnits, -3);
  assert.equal(line.varianceDollars, -7.5);
});