import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { NextRequest } from 'next/server';
import { POST as postRetagTask } from '@/app/api/receiving-invoices/retag-tasks/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import {
  createPriceRetagTaskForInvoice,
  listOpenPriceRetagTasks,
  markAllPriceRetagLinesDone,
  markPriceRetagLineDone,
} from '@/lib/domains/receiving/priceRetagTasks';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

function setScopeAuth(user: {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'INVENTORY_MANAGER';
  position: string;
  hourlyRate: null;
} | null) {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<typeof user>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = async () => user;
}

function setScopeCookie(storeId: string | null) {
  (globalThis as { __freshloopActiveStoreCookieTest?: string | null }).__freshloopActiveStoreCookieTest =
    storeId;
}

function clearScopeTestHooks() {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<unknown>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = null;
  delete (globalThis as { __freshloopActiveStoreCookieTest?: string | null })
    .__freshloopActiveStoreCookieTest;
}

test('retag tasks are isolated by store', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `retag-store-${Date.now()}`;
  const storeA = await prisma.store.create({
    data: {
      name: `Retag A ${stamp}`,
      slug: `rt-a-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });
  const storeB = await prisma.store.create({
    data: {
      name: `Retag B ${stamp}`,
      slug: `rt-b-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });

  const scopeUser = await prisma.user.create({
    data: {
      name: 'Scope IM',
      email: `${stamp}-scope@example.com`,
      position: 'Receiver',
      role: 'INVENTORY_MANAGER',
      storeId: storeA.id,
    },
  });

  async function invoiceFixture(storeId: string | null, label: string) {
    const supplier = await prisma.supplier.create({ data: { name: `S ${label} ${stamp}` } });
    const invoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: `S ${label} ${stamp}`,
        supplierId: supplier.id,
        ...(storeId ? { storeId } : {}),
        invoiceNumber: `INV-${label}-${stamp}`,
        invoiceDate: new Date('2026-01-05T00:00:00.000Z'),
        totalAmount: 2,
        departmentBreakdown: { PRODUCE: 2 },
        status: 'RECEIVED',
      },
    });
    const product = await prisma.product.create({
      data: {
        name: `P ${label} ${stamp}`,
        department: 'PRODUCE',
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 1,
      },
    });
    await prisma.supplierActivity.create({
      data: {
        supplierId: supplier.id,
        type: 'PRICE_CHANGE',
        source: 'AUTO',
        productId: product.id,
        vendorInvoiceId: invoice.id,
        oldCost: 1,
        newCost: 2,
        actorId: 'system',
      },
    });
    return { supplier, invoice, product };
  }

  setScopeAuth({
    id: scopeUser.id,
    name: scopeUser.name,
    email: scopeUser.email,
    role: 'INVENTORY_MANAGER',
    position: scopeUser.position,
    hourlyRate: null,
  });
  setScopeCookie(storeA.id);

  const fixtureA = await invoiceFixture(storeA.id, 'A');
  const fixtureB = await invoiceFixture(storeA.id, 'B');

  const taskA = await createPriceRetagTaskForInvoice({
    invoiceId: fixtureA.invoice.id,
    createdBy: scopeUser.id,
  });
  const taskB = await createPriceRetagTaskForInvoice({
    invoiceId: fixtureB.invoice.id,
    createdBy: scopeUser.id,
  });

  t.after(async () => {
    clearScopeTestHooks();
    const invoiceIds = [fixtureA.invoice.id, fixtureB.invoice.id];
    await prisma.priceRetagTaskLine.deleteMany({ where: { task: { vendorInvoiceId: { in: invoiceIds } } } });
    await prisma.priceRetagTask.deleteMany({ where: { vendorInvoiceId: { in: invoiceIds } } });
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: { in: invoiceIds } } });
    await prisma.vendorInvoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.supplier.deleteMany({ where: { id: { in: [fixtureA.supplier.id, fixtureB.supplier.id] } } });
    await prisma.product.deleteMany({ where: { id: { in: [fixtureA.product.id, fixtureB.product.id] } } });
    await prisma.user.deleteMany({ where: { id: scopeUser.id } });
    await prisma.store.deleteMany({ where: { id: { in: [storeA.id, storeB.id] } } });
  });
  assert.ok(taskA?.id);
  assert.ok(taskB?.id);
  await prisma.priceRetagTask.update({
    where: { id: taskA!.id },
    data: { storeId: storeA.id },
  });
  await prisma.priceRetagTask.update({
    where: { id: taskB!.id },
    data: { storeId: storeB.id },
  });

  const scope = await getOperationalStoreForRequest();
  assert.equal(scope.storeId, storeA.id);

  const listed = await listOpenPriceRetagTasks();
  assert.ok(listed.some((row) => row.id === taskA!.id));
  assert.ok(!listed.some((row) => row.id === taskB!.id));

  const lineB = taskB!.lines[0];
  assert.ok(lineB?.id);
  assert.equal(
    await markPriceRetagLineDone({
      taskId: taskB!.id,
      lineId: lineB.id,
      actorId: scopeUser.id,
    }),
    null
  );
  assert.equal(
    await markAllPriceRetagLinesDone({
      taskId: taskB!.id,
      actorId: scopeUser.id,
    }),
    null
  );

  const reloaded = await prisma.priceRetagTask.findUnique({
    where: { id: taskB!.id },
    include: { lines: true },
  });
  assert.equal(reloaded?.status, 'OPEN');
  assert.ok(reloaded?.lines.every((line) => line.doneAt == null));
});

test('retag task create is idempotent per invoice', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `retag-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-01-01T00:00:00.000Z'),
      totalAmount: 1,
      departmentBreakdown: { PRODUCE: 1 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 1,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      productId: product.id,
      vendorInvoiceId: invoice.id,
      oldCost: 1,
      newCost: 2,
      actorId: 'system',
    },
  });
  const user = await prisma.user.create({
    data: {
      name: 'Delegate',
      email: `${stamp}-d@example.com`,
      position: 'Admin',
      role: 'ADMIN',
    },
  });

  t.after(async () => {
    await prisma.priceRetagTaskLine.deleteMany({ where: { task: { vendorInvoiceId: invoice.id } } });
    await prisma.priceRetagTask.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  const first = await createPriceRetagTaskForInvoice({ invoiceId: invoice.id, createdBy: user.id });
  const second = await createPriceRetagTaskForInvoice({ invoiceId: invoice.id, createdBy: user.id });
  assert.ok(first?.id);
  assert.equal(second?.id, first?.id);
});

test('mark one retag line done updates task counts', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `retag-one-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-01-02T00:00:00.000Z'),
      totalAmount: 2,
      departmentBreakdown: { PRODUCE: 2 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 1,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      productId: product.id,
      vendorInvoiceId: invoice.id,
      oldCost: 1,
      newCost: 2,
      actorId: 'system',
    },
  });
  const user = await prisma.user.create({
    data: {
      name: 'Delegate',
      email: `${stamp}-one@example.com`,
      position: 'Admin',
      role: 'ADMIN',
    },
  });

  t.after(async () => {
    await prisma.priceRetagTaskLine.deleteMany({ where: { task: { vendorInvoiceId: invoice.id } } });
    await prisma.priceRetagTask.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  const task = await createPriceRetagTaskForInvoice({ invoiceId: invoice.id, createdBy: user.id });
  assert.ok(task?.lines[0]?.id);
  const updated = await markPriceRetagLineDone({
    taskId: task!.id,
    lineId: task!.lines[0]!.id,
    actorId: user.id,
  });
  assert.equal(updated?.doneCount, 1);
  assert.equal(updated?.lineCount, 1);
});

test('mark all retag lines done completes task', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `retag-all-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-01-03T00:00:00.000Z'),
      totalAmount: 2,
      departmentBreakdown: { PRODUCE: 2 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 1,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      productId: product.id,
      vendorInvoiceId: invoice.id,
      oldCost: 1,
      newCost: 2,
      actorId: 'system',
    },
  });
  const user = await prisma.user.create({
    data: {
      name: 'Delegate',
      email: `${stamp}-all@example.com`,
      position: 'Admin',
      role: 'ADMIN',
    },
  });

  t.after(async () => {
    await prisma.priceRetagTaskLine.deleteMany({ where: { task: { vendorInvoiceId: invoice.id } } });
    await prisma.priceRetagTask.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  const task = await createPriceRetagTaskForInvoice({ invoiceId: invoice.id, createdBy: user.id });
  const done = await markAllPriceRetagLinesDone({ taskId: task!.id, actorId: user.id });
  assert.equal(done?.status, 'DONE');
  const open = await listOpenPriceRetagTasks();
  assert.ok(!open.some((row) => row.id === task!.id));
});

test('POST retag delegate roles', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `retag-http-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-01-04T00:00:00.000Z'),
      totalAmount: 2,
      departmentBreakdown: { PRODUCE: 2 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 1,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      productId: product.id,
      vendorInvoiceId: invoice.id,
      oldCost: 1,
      newCost: 2,
      actorId: 'system',
    },
  });

  const clerk = await prisma.user.create({
    data: {
      name: 'Clerk',
      email: `${stamp}-clerk@example.com`,
      position: 'Receiver',
      role: 'RECEIVING_CLERK',
    },
  });
  const storeManager = await prisma.user.create({
    data: {
      name: 'SM',
      email: `${stamp}-sm@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const inventoryManager = await prisma.user.create({
    data: {
      name: 'IM',
      email: `${stamp}-im@example.com`,
      position: 'Receiver',
      role: 'INVENTORY_MANAGER',
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.priceRetagTaskLine.deleteMany({ where: { task: { vendorInvoiceId: invoice.id } } });
    await prisma.priceRetagTask.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({
      where: { id: { in: [clerk.id, storeManager.id, inventoryManager.id] } },
    });
  });

  const body = JSON.stringify({ invoiceId: invoice.id });

  setManagerStaffTestAuth(async () => ({
    id: clerk.id,
    name: clerk.name,
    email: clerk.email,
    role: 'RECEIVING_CLERK',
    position: clerk.position,
    hourlyRate: null,
  }));
  const clerkRes = await readJsonResponse(
    await postRetagTask(new NextRequest('http://localhost/api/receiving-invoices/retag-tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body }))
  );
  assert.equal(clerkRes.status, 403);

  setManagerStaffTestAuth(async () => ({
    id: storeManager.id,
    name: storeManager.name,
    email: storeManager.email,
    role: 'STORE_MANAGER',
    position: storeManager.position,
    hourlyRate: null,
  }));
  const smRes = await readJsonResponse(
    await postRetagTask(new NextRequest('http://localhost/api/receiving-invoices/retag-tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body }))
  );
  assert.equal(smRes.status, 403);

  setManagerStaffTestAuth(async () => ({
    id: inventoryManager.id,
    name: inventoryManager.name,
    email: inventoryManager.email,
    role: 'INVENTORY_MANAGER',
    position: inventoryManager.position,
    hourlyRate: null,
  }));
  const imRes = await readJsonResponse(
    await postRetagTask(new NextRequest('http://localhost/api/receiving-invoices/retag-tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body }))
  );
  assert.equal(imRes.status, 200);
});