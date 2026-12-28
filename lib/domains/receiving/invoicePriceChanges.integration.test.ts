import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/receiving-invoices/price-changes/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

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