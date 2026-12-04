import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { bulkCreateConfirmedNewItems } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test(
  'confirm creates one SKU per new line and a second confirm does not',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `beer-new-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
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
      },
    ];

    const input = {
      staffId,
      supplierId: supplier.id,
      supplierName: supplier.name,
      invoiceNumber,
      invoiceDate: '2026-11-02',
      lines,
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
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    });

    const beforeSkus = await prisma.product.count({ where: { name: { in: names } } });
    const beforeLedger = await prisma.inventoryTransaction.count({
      where: { notes: { contains: stamp } },
    });
    assert.equal(beforeSkus, 0);
    assert.equal(beforeLedger, 0);

    const preview = await bulkCreateConfirmedNewItems({ ...input, confirm: false });
    assert.equal(preview.skusCreated, 0);
    assert.equal(preview.receiptsPosted, 0);
    assert.equal(await prisma.product.count({ where: { name: { in: names } } }), 0);
    assert.equal(
      await prisma.inventoryTransaction.count({ where: { notes: { contains: stamp } } }),
      0
    );

    await assert.rejects(
      () =>
        bulkCreateConfirmedNewItems({
          ...input,
          confirm: true,
          lines: [{ ...lines[0], create_new: false, product_id: '' }],
        }),
      /catalog/
    );
    assert.equal(await prisma.product.count({ where: { name: { in: names } } }), 0);

    const created = await bulkCreateConfirmedNewItems({ ...input, confirm: true });
    assert.equal(created.skusCreated, 2);
    assert.equal(created.receiptsPosted, 2);
    const products = await prisma.product.findMany({
      where: { name: { in: names } },
      select: { name: true, department: true },
    });
    assert.equal(products.length, 2);
    assert.equal(products.find((row) => row.name === names[0])?.department, 'BEER_ALCOHOL');
    assert.equal(products.find((row) => row.name === names[1])?.department, 'PRODUCE');
    const ledgerAfter = await prisma.inventoryTransaction.count({
      where: { notes: { contains: stamp } },
    });
    assert.equal(ledgerAfter, 2);

    const again = await bulkCreateConfirmedNewItems({ ...input, confirm: true });
    assert.equal(again.skusCreated, 0);
    assert.equal(again.receiptsPosted, 0);
    assert.equal(await prisma.product.count({ where: { name: { in: names } } }), 2);
    assert.equal(
      await prisma.inventoryTransaction.count({ where: { notes: { contains: stamp } } }),
      ledgerAfter
    );

    const [left, right] = await Promise.all([
      bulkCreateConfirmedNewItems({ ...input, confirm: true }),
      bulkCreateConfirmedNewItems({ ...input, confirm: true }),
    ]);
    assert.equal(left.skusCreated, 0);
    assert.equal(right.skusCreated, 0);
    assert.equal(await prisma.product.count({ where: { name: { in: names } } }), 2);
    assert.equal(
      await prisma.inventoryTransaction.count({ where: { notes: { contains: stamp } } }),
      ledgerAfter
    );
  }
);
