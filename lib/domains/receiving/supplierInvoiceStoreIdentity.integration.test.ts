import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import {
  commitInvoiceOcrReceipts,
  saveInvoiceOcrDraft,
} from '@/lib/domains/receiving/invoiceOcrCommit';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import { vendorInvoiceDuplicateKey } from '@/lib/domains/receiving/invoiceOcrCommit';
import {
  reconcileSupplierInvoice,
  resolveSupplierInvoice,
} from '@/lib/domains/receiving/supplierInvoiceIdentity';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('supplier invoice identity is scoped per store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const stamp = `ms-inv-${Date.now()}`;
  const invoiceNumber = `3613-${stamp}`;
  const invoiceDate = '2026-12-21';
  const lineName = `Foragers Kale ${stamp}`;
  const supplier = await prisma.supplier.create({ data: { name: `Foragers Farms ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name: lineName,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 3,
      shelfLifeDays: 5,
    },
  });
  const staffId = `staff-${stamp}`;

  t.after(async () => {
    const deliveryIds = (
      await prisma.receivingDelivery.findMany({
        where: { productId: product.id },
        select: { id: true },
      })
    ).map((row) => row.id);
    if (deliveryIds.length > 0) {
      await prisma.ledgerIdempotencyKey.deleteMany({
        where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
      });
    }
    await prisma.receivingDelivery.deleteMany({ where: { productId: product.id } });
    await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.invoiceOcrDraft.deleteMany({ where: { staffId } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
  });

  const draftA = await saveInvoiceOcrDraft(staffId, {
    vendorName: supplier.name,
    invoiceNumber,
    invoiceDate,
    totalAmount: 12,
    departmentBreakdown: { PRODUCE: 12 },
    lines: [
      {
        product_id: product.id,
        quantity: 4,
        quantity_kind: 'units',
        unit_cost: 3,
        line_name: lineName,
        department: 'PRODUCE',
        line_confidence: 0.95,
        requires_approval: false,
      },
    ],
  });

  const commitInput = {
    staffId,
    referenceId: invoiceNumber,
    draftId: draftA.id,
    actorIsManager: true,
    manualReviewOverride: true,
    confirmedItems: [
      {
        product_id: product.id,
        quantity: 4,
        quantity_kind: 'units' as const,
        unit_cost: 3,
        line_name: lineName,
        department: 'PRODUCE' as const,
        line_confidence: 0.95,
      },
    ],
    invoiceMeta: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber,
      invoiceDate,
      totalAmount: 12,
      departmentBreakdown: { PRODUCE: 12 },
    },
  };

  const storeACommit = await commitInvoiceOcrReceipts(commitInput);
  assert.ok(storeACommit.transactionsCreated > 0);
  const docsAfterA = await prisma.supplierInvoiceDocument.findMany({
    where: { supplierId: supplier.id, invoiceNumber },
    include: { lines: true },
  });
  assert.equal(docsAfterA.length, 1);
  const docA = docsAfterA[0]!;
  assert.equal(docA.storeId, storeA.id);
  const lineIdsA = docA.lines.map((line) => line.id).sort();
  const deliveriesA = await prisma.receivingDelivery.findMany({
    where: { id: { in: lineIdsA } },
    select: { id: true, storeId: true },
  });
  assert.equal(deliveriesA.length, lineIdsA.length);
  const vendorA = await prisma.vendorInvoice.findFirst({
    where: { supplierId: supplier.id, invoiceNumber },
  });
  assert.ok(vendorA);
  assert.equal(vendorA.storeId, storeA.id);

  const snapshotA = {
    docId: docA.id,
    lineIds: lineIdsA,
    deliveryCount: deliveriesA.length,
    txCount: await prisma.inventoryTransaction.count({
      where: { productId: product.id, transactionType: TransactionType.Receive },
    }),
    lotCount: await prisma.inventoryLot.count({ where: { productId: product.id } }),
    stock: await getCurrentStock(product.id, InventoryLocation.Retail_Floor),
    vendorId: vendorA.id,
  };

  const resolvedB = await resolveSupplierInvoice({
    storeId: storeB.id,
    supplierId: supplier.id,
    invoiceNumber,
    invoiceDate,
    lines: [{ printedName: lineName }],
  });
  assert.equal(resolvedB.ok, true);
  if (!resolvedB.ok) return;
  assert.equal(resolvedB.created, true);
  const docB = await prisma.supplierInvoiceDocument.findFirst({
    where: { id: resolvedB.documentId },
    include: { lines: true },
  });
  assert.ok(docB);
  assert.equal(docB.storeId, storeB.id);
  assert.notEqual(docB.id, snapshotA.docId);
  const lineIdsB = docB.lines.map((line) => line.id).sort();
  assert.notDeepEqual(lineIdsB, snapshotA.lineIds);

  const batchPost = await prisma.$transaction(async (tx) =>
    postInvoiceReceiptBatch(
      tx,
      [
        {
          itemName: lineName,
          productId: product.id,
          casesReceived: 4,
          caseCost: 3,
          packSize: 1,
          splitFactor: 1,
          retailUnit: 'units',
          marginMode: '40',
          currentRetailPrice: 0,
          externalLogId: resolvedB.lines[0]!.deliveryId,
          supplierId: supplier.id,
          department: 'PRODUCE',
        },
      ],
      { staffId, supplierName: supplier.name, supplierId: supplier.id }
    )
  );
  assert.equal(batchPost.postedRows.filter((row) => row.stock.posted && row.stock.idempotent !== true).length, 1);

  const dup = vendorInvoiceDuplicateKey({
    supplierId: supplier.id,
    invoiceNumber,
    invoiceDate: new Date(`${invoiceDate}T00:00:00.000Z`),
  });
  const storeBHeader = await prisma.vendorInvoice.create({
    data: {
      storeId: storeB.id,
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber: dup.storedInvoiceNumber,
      invoiceDate: dup.invoiceDate,
      totalAmount: 12,
      departmentBreakdown: { PRODUCE: 12 },
      status: 'RECEIVED',
    },
  });

  const deliveriesB = await prisma.receivingDelivery.findMany({
    where: { id: { in: lineIdsB } },
  });
  assert.equal(deliveriesB.length, lineIdsB.length);
  assert.ok(
    await prisma.inventoryTransaction.findFirst({
      where: {
        productId: product.id,
        transactionType: TransactionType.Receive,
        storeId: storeA.id,
      },
    })
  );
  assert.ok(await prisma.inventoryLot.findFirst({ where: { productId: product.id } }));

  const docAAfter = await prisma.supplierInvoiceDocument.findUnique({ where: { id: snapshotA.docId } });
  assert.ok(docAAfter);
  const lineIdsAAfter = (
    await prisma.supplierInvoiceLine.findMany({
      where: { documentId: snapshotA.docId },
      select: { id: true },
    })
  )
    .map((row) => row.id)
    .sort();
  assert.deepEqual(lineIdsAAfter, snapshotA.lineIds);
  assert.equal(
    await prisma.receivingDelivery.count({ where: { id: { in: snapshotA.lineIds } } }),
    snapshotA.deliveryCount
  );
  assert.equal(
    await prisma.inventoryTransaction.count({
      where: { productId: product.id, transactionType: TransactionType.Receive },
    }),
    snapshotA.txCount + 1
  );
  assert.equal(await prisma.inventoryLot.count({ where: { productId: product.id } }), snapshotA.lotCount + 1);
  assert.equal((await prisma.vendorInvoice.findUnique({ where: { id: snapshotA.vendorId } }))?.storeId, storeA.id);
  assert.equal(storeBHeader.storeId, storeB.id);

  const resolvedBAgain = await resolveSupplierInvoice({
    storeId: storeB.id,
    supplierId: supplier.id,
    invoiceNumber,
    invoiceDate,
    lines: [{ printedName: lineName }],
  });
  assert.equal(resolvedBAgain.ok, true);
  if (resolvedBAgain.ok) assert.equal(resolvedBAgain.created, false);

  const batchAgain = await prisma.$transaction(async (tx) =>
    postInvoiceReceiptBatch(
      tx,
      [
        {
          itemName: lineName,
          productId: product.id,
          casesReceived: 4,
          caseCost: 3,
          packSize: 1,
          splitFactor: 1,
          retailUnit: 'units',
          marginMode: '40',
          currentRetailPrice: 0,
          externalLogId: resolvedBAgain.ok ? resolvedBAgain.lines[0]!.deliveryId : '',
          supplierId: supplier.id,
          department: 'PRODUCE',
        },
      ],
      { staffId, supplierName: supplier.name, supplierId: supplier.id }
    )
  );
  assert.equal(
    batchAgain.postedRows.filter((row) => row.stock.posted && row.stock.idempotent !== true).length,
    0
  );

  const storeAAgain = await commitInvoiceOcrReceipts(commitInput);
  assert.equal(storeAAgain.transactionsCreated, 0);

  const linesOnDocABefore = await prisma.supplierInvoiceLine.count({
    where: { documentId: snapshotA.docId },
  });
  const bonusName = `${lineName} bonus`;
  const reconcileAddLine = await reconcileSupplierInvoice({
    actorId: staffId,
    actorRole: 'ADMIN',
    action: 'add-lines',
    storeId: storeB.id,
    supplierId: supplier.id,
    invoiceNumber,
    invoiceDate,
    lines: [{ printedName: lineName }, { printedName: bonusName }],
    confirmNewPrintedNames: [bonusName],
  });
  assert.equal(reconcileAddLine.ok, true);
  assert.equal(
    await prisma.supplierInvoiceLine.count({ where: { documentId: snapshotA.docId } }),
    linesOnDocABefore
  );
});