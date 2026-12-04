import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test(
  'confirm on the commit path creates one SKU per new line and a second confirm does not',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `beer-commit-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const supplier = await prisma.supplier.create({ data: { name: `Brewery ${stamp}` } });
    const staffId = `staff-${stamp}`;
    const invoiceNumber = `INV-${stamp}`;
    const names = [`Headspace IPA ${stamp}`, `Blueberry ${stamp}`];
    const lines = [
      {
        product_id: '',
        create_new: true,
        quantity: 2,
        quantity_kind: 'units' as const,
        unit_cost: 9,
        line_name: names[0],
        department: 'BEER_ALCOHOL' as const,
        case_pack_size: 1,
        line_confidence: 0.99,
      },
      {
        product_id: '',
        create_new: true,
        quantity: 3,
        quantity_kind: 'units' as const,
        unit_cost: 4,
        line_name: names[1],
        department: 'PRODUCE' as const,
        case_pack_size: 1,
        line_confidence: 0.99,
      },
    ];
    const commitInput = {
      staffId,
      referenceId: invoiceNumber,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: lines,
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber,
        invoiceDate: '2026-11-02',
        totalAmount: 30,
        departmentBreakdown: { PRODUCE: 12, BEER_ALCOHOL: 18 },
      },
    };

    t.after(async () => {
      const products = await prisma.product.findMany({
        where: { name: { in: names } },
        select: { id: true },
      });
      const productIds = products.map((row) => row.id);
      const deliveries = await prisma.receivingDelivery.findMany({
        where: { itemName: { in: names } },
        select: { id: true },
      });
      const deliveryIds = deliveries.map((row) => row.id);
      await prisma.ledgerIdempotencyKey.deleteMany({
        where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
      });
      await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    });

    const skuCount = () => prisma.product.count({ where: { name: { in: names } } });
    const ledgerCount = () =>
      prisma.inventoryTransaction.count({ where: { notes: { contains: stamp } } });

    assert.equal(await skuCount(), 0);
    assert.equal(await ledgerCount(), 0);

    await commitInvoiceOcrReceipts(commitInput);
    const products = await prisma.product.findMany({
      where: { name: { in: names } },
      select: { name: true, department: true },
    });
    assert.equal(products.length, 2);
    assert.equal(products.find((row) => row.name === names[0])?.department, 'BEER_ALCOHOL');
    assert.equal(products.find((row) => row.name === names[1])?.department, 'PRODUCE');
    assert.equal(await ledgerCount(), 2);

    await commitInvoiceOcrReceipts(commitInput);
    assert.equal(await skuCount(), 2);
    assert.equal(await ledgerCount(), 2);

    await Promise.all([commitInvoiceOcrReceipts(commitInput), commitInvoiceOcrReceipts(commitInput)]);
    assert.equal(await skuCount(), 2);
    assert.equal(await ledgerCount(), 2);
  }
);
