import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test(
  'confirm persists new-item retail, pack unit, shelf life, department, and supplier alias',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `new-item-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const supplier = await prisma.supplier.create({ data: { name: `GSSBABABA ${stamp}` } });
    const staffId = `staff-${stamp}`;
    const invoiceNumber = `INV-${stamp}`;
    const lineName = `2% Milk 4L ${stamp}`;
    const printedName = `2% MILK 4L ${stamp}`;

    t.after(async () => {
      const product = await prisma.product.findFirst({
        where: { name: lineName },
        select: { id: true },
      });
      if (product) {
        await prisma.supplierProductMatch.deleteMany({ where: { productId: product.id } });
        const deliveries = await prisma.receivingDelivery.findMany({
          where: { itemName: lineName },
          select: { id: true },
        });
        const deliveryIds = deliveries.map((row) => row.id);
        await prisma.ledgerIdempotencyKey.deleteMany({
          where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
        });
        await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
        await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
        await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
        await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
        await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
        await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
        await prisma.product.delete({ where: { id: product.id } });
      }
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    await commitInvoiceOcrReceipts({
      staffId,
      referenceId: invoiceNumber,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 4,
          quantity_kind: 'units',
          unit_cost: 24,
          line_name: lineName,
          printed_name: printedName,
          department: 'DAIRY',
          department_assumed: false,
          case_pack_size: 4,
          retail_price: 5.99,
          pack_unit: 'EA',
          shelf_life_days: 8,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber,
        invoiceDate: '2026-12-28',
        totalAmount: 96,
        departmentBreakdown: { DAIRY: 96 },
      },
    });

    const product = await prisma.product.findFirst({
      where: { name: lineName },
      select: {
        id: true,
        retailPrice: true,
        packMeasureUnit: true,
        shelfLifeDays: true,
        shelfLifeSetAt: true,
        department: true,
        casePackSize: true,
      },
    });
    assert.ok(product);
    assert.equal(product.retailPrice, 5.99);
    assert.equal(product.packMeasureUnit, 'each');
    assert.equal(product.shelfLifeDays, 8);
    assert.ok(product.shelfLifeSetAt);
    assert.equal(product.department, 'DAIRY');
    assert.equal(product.casePackSize, 4);

    const alias = await prisma.supplierProductMatch.findFirst({
      where: { supplierId: supplier.id, productId: product.id },
    });
    assert.ok(alias);
  }
);
