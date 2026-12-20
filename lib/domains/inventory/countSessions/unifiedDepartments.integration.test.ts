import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { departmentAdminDb } from '@/lib/domains/catalog/departmentAdminStore';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { isFullCountSession } from '@/lib/domains/inventory/countSessions/cycleCountDue';
import {
  createCountRequest,
  findLinkableCountRequest,
  linkCountSessionToRequest,
  touchCountRequestOnApprove,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { createCountSession } from '@/lib/domains/inventory/countSessions/countSessions';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { listCountSessionProducts } from '@/lib/domains/inventory/countSessions/countSessionProducts';
import { effectiveScopeDepartment } from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import {
  findOrCreatePurchaseProduct,
  updateProductCatalogMeta,
} from '@/lib/domains/inventory/stock';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';

const skip = !isFreshloopCiTestDatabase(process.env.DATABASE_URL) && !canRunDbIntegrationTests();

function stamp() {
  return `TEST_UD_${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
}

test('unified departments integration on PG', { skip }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;
  await ensureCountSessionsFixtureStore();

  const suffix = stamp();
  const customCode = `UD_CUSTOM_${suffix}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 32);
  const managerId = `mgr-${suffix}`;

  const customRef = await departmentAdminDb.insert({
    code: customCode,
    name: `Custom ${suffix}`,
    active: true,
    sortOrder: 9980,
  });

  const uncategorizedProduct = await prisma.product.create({
    data: {
      name: `Uncat ${suffix}`,
      department: 'UNCATEGORIZED',
      departmentId: null,
      supplier: 'Test',
      standardCost: 1,
      retailPrice: 2,
    },
  });

  const customProduct = await prisma.product.create({
    data: {
      name: `Custom dept ${suffix}`,
      department: 'UNCATEGORIZED',
      departmentId: customRef.id,
      supplier: 'Test',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  t.after(async () => {
    await prisma.countLine.deleteMany({
      where: { session: { scopeDepartmentCode: customCode } },
    });
    await prisma.countSession.deleteMany({ where: { scopeDepartmentCode: customCode } });
    await prisma.countRequest.deleteMany({ where: { departmentCodes: { has: customCode } } });
    await prisma.product.deleteMany({
      where: { id: { in: [uncategorizedProduct.id, customProduct.id] } },
    });
    await prisma.departmentRef.deleteMany({ where: { id: customRef.id } }).catch(() => undefined);
  });

  const session = await createCountSession({
    actorId: managerId,
    scopeDepartment: customCode,
  });
  const stored = await prisma.countSession.findUniqueOrThrow({ where: { id: session.id } });
  assert.equal(stored.scopeDepartment, 'UNCATEGORIZED');
  assert.equal(stored.scopeDepartmentCode, customCode);
  assert.equal(session.scopeDepartment, customCode);

  await assert.rejects(
    () => createCountSession({ actorId: managerId, scopeDepartment: 'NOT_A_REAL_CODE' }),
    (error: unknown) =>
      error instanceof InventoryLedgerError && error.code === 'DEPARTMENT_INVALID'
  );

  await departmentAdminDb.update(customRef.id, { active: false });
  await assert.rejects(
    () => createCountSession({ actorId: managerId, scopeDepartment: customCode }),
    (error: unknown) =>
      error instanceof InventoryLedgerError && error.code === 'DEPARTMENT_INVALID'
  );
  await departmentAdminDb.update(customRef.id, { active: true });

  const queue = await listCountSessionProducts(session.id);
  assert.ok(queue.some((row) => row.id === customProduct.id));
  assert.equal(
    queue.some((row) => row.id === uncategorizedProduct.id),
    false
  );

  const request = await createCountRequest({
    actorId: managerId,
    dueDate: torontoToday(),
    scope: 'DEPARTMENTS',
    departments: [customCode, 'PRODUCE'],
  });
  assert.ok(request.departments.includes(customCode));
  assert.ok(request.departments.includes('PRODUCE'));
  const link = await findLinkableCountRequest({
    storeId: session.storeId,
    scopeDepartment: customCode,
  });
  assert.ok(link);

  assert.equal(
    isFullCountSession({
      scopeLocation: null,
      scopeDepartment: effectiveScopeDepartment(stored),
    }),
    false
  );

  assert.ok((await departmentAdminDb.countReferences(customRef)) >= 1);
  assert.equal(await departmentAdminDb.deleteIfUnused(customRef), 'in_use');

  await prisma.countSession.delete({ where: { id: session.id } });
  await prisma.countRequest.delete({ where: { id: request.id } });
  assert.ok((await departmentAdminDb.countReferences(customRef)) >= 0);

  const created = await findOrCreatePurchaseProduct({
    itemName: `New SKU ${suffix}`,
    department: customCode,
    catalogCreateNew: true,
    supplier: 'Test',
  });
  assert.ok(created);
  const saved = await prisma.product.findUniqueOrThrow({ where: { id: created!.id } });
  assert.equal(saved.department, 'UNCATEGORIZED');
  assert.equal(saved.departmentId, customRef.id);
  await prisma.product.delete({ where: { id: created!.id } });

  await assert.rejects(
    () =>
      updateProductCatalogMeta({
        productId: customProduct.id,
        department: 'NOT_VALID',
      }),
    (error: unknown) => error instanceof Error && error.message === 'Invalid department.'
  );
});

test('unified departments: custom-only count request completes after approved session', { skip }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;
  await ensureCountSessionsFixtureStore();

  const suffix = stamp();
  const customCode = `UD_ONLY_${suffix}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 32);
  const managerId = `mgr-only-${suffix}`;

  const customRef = await departmentAdminDb.insert({
    code: customCode,
    name: `Only ${suffix}`,
    active: true,
    sortOrder: 9979,
  });

  t.after(async () => {
    await prisma.countSession.deleteMany({ where: { scopeDepartmentCode: customCode } });
    await prisma.countRequest.deleteMany({ where: { departmentCodes: { has: customCode } } });
    await prisma.departmentRef.deleteMany({ where: { id: customRef.id } }).catch(() => undefined);
  });

  const request = await createCountRequest({
    actorId: managerId,
    dueDate: torontoToday(),
    scope: 'DEPARTMENTS',
    departments: [customCode],
  });
  assert.deepEqual(request.departments, [customCode]);

  const session = await createCountSession({
    actorId: managerId,
    scopeDepartment: customCode,
  });

  await prisma.$transaction(async (tx) => {
    await linkCountSessionToRequest(tx, {
      sessionId: session.id,
      requestId: request.id,
      scope: 'DEPARTMENTS',
    });
    await tx.countSession.update({
      where: { id: session.id },
      data: { status: 'APPROVED', countRequestId: request.id },
    });
    await touchCountRequestOnApprove(tx, {
      sessionId: session.id,
      countRequestId: request.id,
    });
  });

  const done = await prisma.countRequest.findUniqueOrThrow({ where: { id: request.id } });
  assert.equal(done.status, 'COMPLETED');
});