import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test(
  'concurrent invoice OCR commits post stock once for the same document',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `ocr-commit-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const supplier = await prisma.supplier.create({ data: { name: `Vendor ${stamp}` } });
    const staffId = `staff-${stamp}`;
    const invoiceNumber = `INV-${stamp}`;
    const lineName = `OCR Kale ${stamp}`;
    const commitInput = {
      staffId,
      referenceId: invoiceNumber,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: '',
          create_new: true,
          quantity: 4,
          quantity_kind: 'units' as const,
          unit_cost: 2.5,
          line_name: lineName,
          department: 'PRODUCE' as const,
          case_pack_size: 1,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber,
        invoiceDate: '2026-11-02',
        totalAmount: 10,
        departmentBreakdown: { PRODUCE: 10 },
      },
    };

    t.after(async () => {
      const product = await prisma.product.findFirst({
        where: { name: lineName },
        select: { id: true },
      });
      if (!product) return;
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
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    const receiptCount = () =>
      prisma.inventoryTransaction.count({
        where: { notes: { contains: stamp } },
      });

    await commitInvoiceOcrReceipts(commitInput);
    assert.equal(await receiptCount(), 1);

    await Promise.all([commitInvoiceOcrReceipts(commitInput), commitInvoiceOcrReceipts(commitInput)]);
    assert.equal(await receiptCount(), 1);
  }
);