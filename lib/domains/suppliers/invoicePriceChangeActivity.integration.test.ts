import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  loadPreConfirmUnitCosts,
  recordInvoicePriceChangeActivities,
} from '@/lib/domains/suppliers/invoicePriceChangeActivity';
import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function receiptPost(input: {
  productId: string;
  caseCost: number;
  itemName?: string;
}): ReceivingLogPostInput {
  return {
    itemName: input.itemName ?? 'Line',
    productId: input.productId,
    casesReceived: 1,
    caseCost: input.caseCost,
    packSize: 1,
    splitFactor: 1,
    retailUnit: 'each',
    marginMode: '40',
    currentRetailPrice: 10,
  };
}

test('recordInvoicePriceChangeActivities dedupes double confirm on one invoice', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `PC Supplier ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name: `PC Product ${stamp}`,
      department: 'GROCERY',
      receiveCaseCost: 10,
      casePackSize: 1,
      standardCost: 10,
      retailPrice: 14,
    },
  });
  const actor = await prisma.user.create({
    data: {
      name: `Actor ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const invoice = await prisma.vendorInvoice.create({
    data: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: new Date('2026-06-01'),
      totalAmount: 20,
      departmentBreakdown: { GROCERY: 20 },
    },
  });

  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: product.id } }).catch(() => undefined);
    await prisma.supplier.deleteMany({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: actor.id } }).catch(() => undefined);
  });

  const posts = [receiptPost({ productId: product.id, caseCost: 14 })];
  const packUnitCost = (post: ReceivingLogPostInput) => post.caseCost / post.packSize;

  await prisma.$transaction(async (tx) => {
    const costBefore = await loadPreConfirmUnitCosts(tx, [product.id]);
    const base = {
      tx,
      supplierId: supplier.id,
      vendorInvoiceId: invoice.id,
      invoiceRef: invoice.invoiceNumber,
      actorId: actor.id,
      posts,
      packUnitCost,
      costBefore,
    };
    await recordInvoicePriceChangeActivities(base);
    await recordInvoicePriceChangeActivities(base);
  });

  const count = await prisma.supplierActivity.count({
    where: {
      supplierId: supplier.id,
      productId: product.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      vendorInvoiceId: invoice.id,
      note: null,
    },
  });
  assert.equal(count, 1);
});

test('recordInvoicePriceChangeActivities keeps separate rows per invoice', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `pc2-${Date.now()}`;
  const supplier = await prisma.supplier.create({ data: { name: `PC2 Supplier ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name: `PC2 Product ${stamp}`,
      department: 'GROCERY',
      receiveCaseCost: 10,
      casePackSize: 1,
      standardCost: 10,
      retailPrice: 14,
    },
  });
  const actor = await prisma.user.create({
    data: {
      name: `Actor2 ${stamp}`,
      email: `${stamp}2@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const invoiceA = await prisma.vendorInvoice.create({
    data: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber: `INV-A-${stamp}`,
      invoiceDate: new Date('2026-06-01'),
      totalAmount: 20,
      departmentBreakdown: { GROCERY: 20 },
    },
  });
  const invoiceB = await prisma.vendorInvoice.create({
    data: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber: `INV-B-${stamp}`,
      invoiceDate: new Date('2026-06-02'),
      totalAmount: 20,
      departmentBreakdown: { GROCERY: 20 },
    },
  });

  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: product.id } }).catch(() => undefined);
    await prisma.supplier.deleteMany({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: actor.id } }).catch(() => undefined);
  });

  const posts = [receiptPost({ productId: product.id, caseCost: 14 })];
  const packUnitCost = (post: ReceivingLogPostInput) => post.caseCost / post.packSize;

  await prisma.$transaction(async (tx) => {
    const costBefore = await loadPreConfirmUnitCosts(tx, [product.id]);
    for (const invoice of [invoiceA, invoiceB]) {
      await recordInvoicePriceChangeActivities({
        tx,
        supplierId: supplier.id,
        vendorInvoiceId: invoice.id,
        invoiceRef: invoice.invoiceNumber,
        actorId: actor.id,
        posts,
        packUnitCost,
        costBefore,
      });
    }
  });

  const count = await prisma.supplierActivity.count({
    where: {
      supplierId: supplier.id,
      productId: product.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      note: null,
    },
  });
  assert.equal(count, 2);
});