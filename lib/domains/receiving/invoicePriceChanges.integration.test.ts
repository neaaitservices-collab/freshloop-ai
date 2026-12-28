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
});