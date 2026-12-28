import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/receiving-invoices/price-changes/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { prisma } from '@/lib/domains/inventory/ledger';
import { loadInvoicePriceChanges } from '@/lib/domains/receiving/invoicePriceChanges';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

function setScopeAuth(user: {
  id: string;
  name: string;
  email: string;
  role: 'INVENTORY_MANAGER';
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

test('GET price-changes returns shelf and margin hints', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-02-01T00:00:00.000Z'),
      totalAmount: 10,
      departmentBreakdown: { PRODUCE: 10 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      shelfLifeDays: 2,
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
  const manager = await prisma.user.create({
    data: {
      name: 'IM',
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'INVENTORY_MANAGER',
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: manager.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: manager.id,
    name: manager.name,
    email: manager.email,
    role: 'INVENTORY_MANAGER',
    position: manager.position,
    hourlyRate: null,
  }));

  const res = await readJsonResponse(
    await GET(new NextRequest(`http://localhost/api/receiving-invoices/price-changes?invoiceId=${invoice.id}`))
  );
  assert.equal(res.status, 200);
  const rows = (res.body as { rows?: unknown[] }).rows;
  assert.ok(Array.isArray(rows) && rows.length >= 1);
  const first = (rows as Array<Record<string, unknown>>)[0];
  assert.ok('currentShelfPrice' in first);
  assert.ok('suggested35' in first);
  assert.ok('suggested40' in first);
});

test('GET price-changes includes exactly threshold PRICE_CHANGE row', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc8-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S8 ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S8 ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV8-${stamp}`,
      invoiceDate: new Date('2026-03-01T00:00:00.000Z'),
      totalAmount: 1.08,
      departmentBreakdown: { PRODUCE: 1.08 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P8 ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1.08,
      retailPrice: 2,
      shelfLifeDays: 2,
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
      newCost: 1.08,
      actorId: 'system',
    },
  });
  const manager = await prisma.user.create({
    data: {
      name: 'IM8',
      email: `${stamp}8@example.com`,
      position: 'Receiver',
      role: 'INVENTORY_MANAGER',
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: manager.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: manager.id,
    name: manager.name,
    email: manager.email,
    role: 'INVENTORY_MANAGER',
    position: manager.position,
    hourlyRate: null,
  }));

  const res = await readJsonResponse(
    await GET(new NextRequest(`http://localhost/api/receiving-invoices/price-changes?invoiceId=${invoice.id}`))
  );
  assert.equal(res.status, 200);
  const rows = (res.body as { rows?: Array<{ productId: string }> }).rows ?? [];
  assert.ok(rows.some((row) => row.productId === product.id));
});

test('GET price-changes rejects receiving clerk', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const clerk = await prisma.user.create({
    data: {
      name: 'Clerk PC',
      email: `pc-clerk-${Date.now()}@example.com`,
      position: 'Receiver',
      role: 'RECEIVING_CLERK',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.user.deleteMany({ where: { id: clerk.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: clerk.id,
    name: clerk.name,
    email: clerk.email,
    role: 'RECEIVING_CLERK',
    position: clerk.position,
    hourlyRate: null,
  }));

  const res = await readJsonResponse(
    await GET(new NextRequest('http://localhost/api/receiving-invoices/price-changes?invoiceId=any'))
  );
  assert.equal(res.status, 403);
});

test('price-changes rows carry exact shelf and suggested margin prices', {
  skip: !canRunDbIntegrationTests(),
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc-exact-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `S ${stamp}` } });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: `S ${stamp}`,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-02-01T00:00:00.000Z'),
      totalAmount: 10,
      departmentBreakdown: { PRODUCE: 10 },
      status: 'RECEIVED',
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `P ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      shelfLifeDays: 2,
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
  const manager = await prisma.user.create({
    data: {
      name: 'IM',
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'INVENTORY_MANAGER',
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.supplierActivity.deleteMany({ where: { vendorInvoiceId: invoice.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: invoice.id } });
    await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.user.deleteMany({ where: { id: manager.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: manager.id,
    name: manager.name,
    email: manager.email,
    role: 'INVENTORY_MANAGER',
    position: manager.position,
    hourlyRate: null,
  }));

  const res = await readJsonResponse(
    await GET(new NextRequest(`http://localhost/api/receiving-invoices/price-changes?invoiceId=${invoice.id}`))
  );
  assert.equal(res.status, 200);
  const rows = (res.body as { rows?: Array<Record<string, unknown>> }).rows ?? [];
  const row = rows.find((entry) => entry.productId === product.id);
  assert.ok(row);
  assert.equal(row?.currentShelfPrice, 4);
  assert.equal(row?.suggested35, 3.08);
  assert.equal(row?.suggested40, 3.33);
});

test("price-changes does not return another store's invoice", { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc-store-${Date.now()}`;
  const storeA = await prisma.store.create({
    data: {
      name: `Store A ${stamp}`,
      slug: `pc-a-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });
  const storeB = await prisma.store.create({
    data: {
      name: `Store B ${stamp}`,
      slug: `pc-b-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });

  const supplierA = await prisma.supplier.create({ data: { name: `SA ${stamp}` } });
  const supplierB = await prisma.supplier.create({ data: { name: `SB ${stamp}` } });
  const invoiceA = await prisma.vendorInvoice.create({
    data: {
      vendorName: `SA ${stamp}`,
      supplierId: supplierA.id,
      storeId: storeA.id,
      invoiceNumber: `INVA-${stamp}`,
      invoiceDate: new Date('2026-03-01T00:00:00.000Z'),
      totalAmount: 10,
      departmentBreakdown: { PRODUCE: 10 },
      status: 'RECEIVED',
    },
  });
  const invoiceB = await prisma.vendorInvoice.create({
    data: {
      vendorName: `SB ${stamp}`,
      supplierId: supplierB.id,
      storeId: storeB.id,
      invoiceNumber: `INVB-${stamp}`,
      invoiceDate: new Date('2026-03-02T00:00:00.000Z'),
      totalAmount: 11,
      departmentBreakdown: { PRODUCE: 11 },
      status: 'RECEIVED',
    },
  });
  const productA = await prisma.product.create({
    data: {
      name: `PA ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      shelfLifeDays: 2,
    },
  });
  const productB = await prisma.product.create({
    data: {
      name: `PB ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      shelfLifeDays: 2,
    },
  });
  await prisma.supplierActivity.createMany({
    data: [
      {
        supplierId: supplierA.id,
        type: 'PRICE_CHANGE',
        source: 'AUTO',
        productId: productA.id,
        vendorInvoiceId: invoiceA.id,
        oldCost: 1,
        newCost: 2,
        actorId: 'system',
      },
      {
        supplierId: supplierB.id,
        type: 'PRICE_CHANGE',
        source: 'AUTO',
        productId: productB.id,
        vendorInvoiceId: invoiceB.id,
        oldCost: 1,
        newCost: 2,
        actorId: 'system',
      },
    ],
  });

  const scopeUser = {
    id: `scope-${stamp}`,
    name: 'Scope IM',
    email: `scope-${stamp}@example.com`,
    role: 'INVENTORY_MANAGER' as const,
    position: 'Receiver',
    hourlyRate: null,
  };

  t.after(async () => {
    clearScopeTestHooks();
    await prisma.supplierActivity.deleteMany({
      where: { vendorInvoiceId: { in: [invoiceA.id, invoiceB.id] } },
    });
    await prisma.vendorInvoice.deleteMany({ where: { id: { in: [invoiceA.id, invoiceB.id] } } });
    await prisma.supplier.deleteMany({ where: { id: { in: [supplierA.id, supplierB.id] } } });
    await prisma.product.deleteMany({ where: { id: { in: [productA.id, productB.id] } } });
    await prisma.store.deleteMany({ where: { id: { in: [storeA.id, storeB.id] } } });
  });

  setScopeAuth(scopeUser);
  setScopeCookie(storeA.id);
  const outOfScope = await loadInvoicePriceChanges(invoiceB.id);
  assert.equal(outOfScope, null);
  const inScope = await loadInvoicePriceChanges(invoiceA.id);
  assert.ok(inScope?.rows.some((row) => row.productId === productA.id));
  assert.ok(!inScope?.rows.some((row) => row.productId === productB.id));
});