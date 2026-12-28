import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { createPriceRetagTaskForInvoice } from '@/lib/domains/receiving/priceRetagTasks';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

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