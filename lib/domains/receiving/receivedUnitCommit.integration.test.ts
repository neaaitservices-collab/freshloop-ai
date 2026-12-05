import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLedgerError, prisma } from '@/lib/domains/inventory/ledger';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('commit posts the converted stock qty and stores the original unit', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `recv-unit-${Date.now()}`;
  const name = `Onions ${stamp}`;
  const supplier = await prisma.supplier.create({ data: { name: `Dock ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name,
      department: 'PRODUCE',
      unitType: 'LBS',
      receivePackSize: 10,
      casePackSize: 10,
      splitFactor: 1,
      yieldMultiplier: 1,
      packMeasureUnit: 'lb',
      yieldMeasureUnit: 'lb',
      standardCost: 1.5,
      retailPrice: 3,
      shelfLifeDays: 4,
    },
  });
  const staffId = `staff-${stamp}`;

  t.after(async () => {
    const deliveries = await prisma.receivingDelivery.findMany({
      where: { catalogProductId: product.id },
      select: { id: true },
    });
    const deliveryIds = deliveries.map((row) => row.id);
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
    });
    await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
  });

  const blocked = commitInvoiceOcrReceipts({
    staffId,
    referenceId: `L-${stamp}`,
    confirmedItems: [
      {
        product_id: product.id,
        quantity: 2,
        received_unit: 'L',
        unit_cost: 4,
        line_name: name,
        department: 'PRODUCE',
        line_confidence: 0.96,
      },
    ],
    invoiceMeta: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber: `L-${stamp}`,
      invoiceDate: '2026-11-20',
      totalAmount: 8,
      departmentBreakdown: { PRODUCE: 8 },
    },
  });
  await assert.rejects(blocked, (error: unknown) => {
    assert.ok(error instanceof InventoryLedgerError);
    assert.match(error.message, /Cannot convert L to lb/);
    return true;
  });
  assert.equal(await prisma.inventoryTransaction.count({ where: { productId: product.id } }), 0);

  const invoiceNumber = `KG-${stamp}`;
  const line = {
    product_id: product.id,
    quantity: 3,
    received_unit: 'kg',
    unit_cost: 2,
    line_name: name,
    department: 'PRODUCE' as const,
    line_confidence: 0.96,
  };
  const meta = {
    vendorName: supplier.name,
    supplierId: supplier.id,
    invoiceNumber,
    invoiceDate: '2026-11-20',
    totalAmount: 6,
    departmentBreakdown: { PRODUCE: 6 },
  };
  let committed: Awaited<ReturnType<typeof commitInvoiceOcrReceipts>>;
  try {
    committed = await commitInvoiceOcrReceipts({
      staffId,
      referenceId: invoiceNumber,
      confirmedItems: [line],
      invoiceMeta: meta,
    });
  } catch (error) {
    assert.ok(error instanceof InventoryLedgerError);
    assert.equal(error.code, 'PRICE_CHANGE_CONFIRM');
    assert.match(error.message, /Confirm this price/);
    assert.equal(await prisma.inventoryTransaction.count({ where: { productId: product.id } }), 0);
    committed = await commitInvoiceOcrReceipts({
      staffId,
      referenceId: invoiceNumber,
      confirmPriceChange: true,
      confirmedItems: [line],
      invoiceMeta: meta,
    });
  }
  const receipt = committed.receipts[0];
  assert.ok(receipt);
  assert.equal(receipt.unitsAdded, 6.61);
  const txn = await prisma.inventoryTransaction.findFirst({
    where: { productId: product.id, transactionType: 'Receive' },
    select: { qtyChange: true },
  });
  assert.equal(txn?.qtyChange, 6.61);
  const storedLine = await prisma.invoiceLineItem.findFirst({
    where: { invoice: { supplierId: supplier.id, invoiceNumber } },
    select: { quantity: true, unit: true, receivedQtyOriginal: true, receivedUnitOriginal: true },
  });
  assert.equal(storedLine?.quantity, 6.61);
  assert.equal(storedLine?.unit, 'lb');
  assert.equal(Number(storedLine?.receivedQtyOriginal), 3);
  assert.equal(storedLine?.receivedUnitOriginal, 'kg');
  const kept = await prisma.product.findUnique({
    where: { id: product.id },
    select: { casePackSize: true, receivePackSize: true, unitType: true },
  });
  assert.equal(kept?.casePackSize, 10);
  assert.equal(kept?.receivePackSize, 10);
  assert.equal(kept?.unitType, 'LBS');
});
