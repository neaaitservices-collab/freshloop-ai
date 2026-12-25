import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { DEMO_INVOICE_NUMBER } from '@/lib/domains/receiving/sampleReceivingGuard';
import { loadAllStoresInvoiceList } from '@/lib/domains/receiving/allStoresInvoiceList';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

function draftPayload(input: {
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  totalAmount: number;
}) {
  return {
    vendorName: input.vendorName,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
    totalAmount: input.totalAmount,
    departmentBreakdown: { PRODUCE: input.totalAmount },
    lines: [
      {
        product_id: '',
        quantity: 1,
        quantity_kind: 'units',
        unit_cost: input.totalAmount,
        line_name: 'Line',
        department: 'PRODUCE',
        line_confidence: 1,
      },
    ],
    scanStatus: 'ready',
    clientScanId: `scan-${input.invoiceNumber}`,
    pageCount: 1,
    scanPages: [
      {
        index: 1,
        status: 'read',
        attempt: 1,
        updatedAt: new Date().toISOString(),
      },
    ],
    dedupedCount: 0,
    dedupedFrom: [],
    printedSubtotal: input.totalAmount,
    pageScanBlockers: [],
    pageScanReviewFlags: [],
  };
}

test('loadAllStoresInvoiceList merges queue and received across stores', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `ail-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const draftIds: string[] = [];
  const supplierIds: string[] = [];
  const documentIds: string[] = [];
  const vendorInvoiceIds: string[] = [];
  const deliveryIds: string[] = [];
  const productIds: string[] = [];

  t.after(async () => {
    if (deliveryIds.length) {
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    }
    if (documentIds.length) {
      await prisma.supplierInvoiceLine.deleteMany({ where: { documentId: { in: documentIds } } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { id: { in: documentIds } } });
    }
    if (vendorInvoiceIds.length) {
      await prisma.vendorInvoice.deleteMany({ where: { id: { in: vendorInvoiceIds } } });
    }
    if (draftIds.length) {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: { in: draftIds } } });
    }
    if (productIds.length) {
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (supplierIds.length) {
      await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-b`, name: `Temp B ${tag}` },
    });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const staff = await prisma.user.findFirst({ select: { id: true } });
  assert.ok(staff?.id);

  const supplierA = await prisma.supplier.create({ data: { name: `Vendor A ${tag}` } });
  const supplierB = await prisma.supplier.create({ data: { name: `Vendor B ${tag}` } });
  supplierIds.push(supplierA.id, supplierB.id);

  const draftA = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      storeId: storeA.id,
      payload: draftPayload({
        vendorName: supplierA.name,
        invoiceNumber: `Q-A-${tag}`,
        invoiceDate: '2026-12-20',
        totalAmount: 40,
      }),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    },
  });
  const draftB = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      storeId: storeB.id,
      payload: draftPayload({
        vendorName: supplierB.name,
        invoiceNumber: `Q-B-${tag}`,
        invoiceDate: '2026-12-19',
        totalAmount: 55,
      }),
      expiresAt: new Date('2000-01-01T00:00:00.000Z'),
    },
  });
  const consumed = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      storeId: storeA.id,
      payload: draftPayload({
        vendorName: 'Consumed',
        invoiceNumber: `CONS-${tag}`,
        invoiceDate: '2026-12-18',
        totalAmount: 1,
      }),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      consumedAt: new Date(),
    },
  });
  const sample = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      storeId: storeB.id,
      payload: draftPayload({
        vendorName: 'Sample',
        invoiceNumber: DEMO_INVOICE_NUMBER,
        invoiceDate: '2026-12-17',
        totalAmount: 1,
      }),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    },
  });
  draftIds.push(draftA.id, draftB.id, consumed.id, sample.id);

  const invoiceDateKey = '2026-12-15';
  const invoiceNumber = `RCV-${tag}`;
  const headerAt = torontoRange(invoiceDateKey, invoiceDateKey).startUtc;

  const docA = await prisma.supplierInvoiceDocument.create({
    data: {
      storeId: storeA.id,
      supplierId: supplierA.id,
      invoiceKey: invoiceNumber,
      invoiceKeyCompact: invoiceNumber.replace(/\s+/g, ''),
      invoiceNumber,
      invoiceDate: invoiceDateKey,
      invoiceDateKey,
      lines: { create: [{ printedKey: 'line-1', occurrence: 1, ordinal: 0 }] },
    },
    include: { lines: true },
  });
  documentIds.push(docA.id);

  const vendorA = await prisma.vendorInvoice.create({
    data: {
      storeId: storeA.id,
      supplierId: supplierA.id,
      vendorName: supplierA.name,
      invoiceNumber,
      invoiceDate: headerAt,
      totalAmount: 88.5,
      departmentBreakdown: { PRODUCE: 88.5 },
      status: 'RECEIVED',
    },
  });
  vendorInvoiceIds.push(vendorA.id);

  const deliveryProduct = await prisma.product.create({
    data: {
      name: `Delivery prod ${tag}`,
      department: 'PRODUCE',
      catalogActive: true,
    },
  });
  productIds.push(deliveryProduct.id);

  const docBLine = await prisma.supplierInvoiceDocument.create({
    data: {
      storeId: null,
      supplierId: supplierB.id,
      invoiceKey: `B-${tag}`,
      invoiceKeyCompact: `B-${tag}`,
      invoiceNumber: `B-${tag}`,
      invoiceDate: '2026-12-14',
      invoiceDateKey: '2026-12-14',
      lines: { create: [{ printedKey: 'line-b', occurrence: 1, ordinal: 0 }] },
    },
    include: { lines: true },
  });
  documentIds.push(docBLine.id);
  await prisma.$executeRaw(
    Prisma.sql`UPDATE supplier_invoice_documents SET store_id = NULL WHERE id = ${docBLine.id}`
  );
  const lineId = docBLine.lines[0]!.id;
  await prisma.receivingDelivery.create({
    data: {
      id: lineId,
      payloadHash: `${tag}-hash`,
      itemName: deliveryProduct.name,
      productId: deliveryProduct.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 12,
      splitFactor: 1,
      unitsAdded: 12,
      productName: deliveryProduct.name,
      storeId: storeB.id,
    },
  });
  deliveryIds.push(lineId);
  const deliveryRow = await prisma.receivingDelivery.findUnique({ where: { id: lineId } });
  assert.equal(deliveryRow?.storeId, storeB.id);

  const unscoped = await prisma.supplierInvoiceDocument.create({
    data: {
      storeId: null,
      supplierId: supplierB.id,
      invoiceKey: `UNM-${tag}`,
      invoiceKeyCompact: `UNM-${tag}`,
      invoiceNumber: `UNM-${tag}`,
      invoiceDate: '2026-12-13',
      invoiceDateKey: '2026-12-13',
      lines: { create: [{ printedKey: 'line-u', occurrence: 1, ordinal: 0 }] },
    },
  });
  documentIds.push(unscoped.id);
  await prisma.$executeRaw(
    Prisma.sql`UPDATE supplier_invoice_documents SET store_id = NULL WHERE id = ${unscoped.id}`
  );

  const result = await loadAllStoresInvoiceList(staff.id);
  const queue = result.rows.filter((row) => row.kind === 'queue');
  const received = result.rows.filter((row) => row.kind === 'received');

  assert.ok(queue.some((row) => row.id === draftA.id && row.storeId === storeA.id));
  assert.ok(queue.some((row) => row.id === draftB.id && row.storeId === storeB.id));
  assert.equal(
    queue.some((row) => row.id === consumed.id),
    false
  );
  assert.equal(
    queue.some((row) => row.id === sample.id),
    false
  );
  assert.ok(queue.some((row) => row.id === draftB.id));

  const firstQueue = result.rows.findIndex((row) => row.kind === 'queue');
  const firstReceived = result.rows.findIndex((row) => row.kind === 'received');
  assert.ok(firstQueue >= 0 && firstReceived >= 0);
  assert.ok(firstQueue < firstReceived);

  const recvA = received.find((row) => row.id === docA.id);
  assert.ok(recvA && recvA.kind === 'received');
  assert.equal(recvA.total, 88.5);

  const recvB = received.find((row) => row.id === docBLine.id);
  assert.ok(recvB);
  assert.equal(recvB.storeId, storeB.id);

  const recvUnm = received.find((row) => row.id === unscoped.id);
  assert.ok(recvUnm);
  assert.equal(recvUnm.storeId, storeA.id);

  const byStore = await loadAllStoresInvoiceList(staff.id, { storeId: storeB.id, status: 'queue' });
  assert.ok(byStore.rows.every((row) => row.storeId === storeB.id && row.kind === 'queue'));

  const search = await loadAllStoresInvoiceList(staff.id, { search: supplierA.name });
  assert.ok(search.rows.some((row) => row.supplierName.includes(supplierA.name)));

  const searchInv = await loadAllStoresInvoiceList(staff.id, { search: `Q-A-${tag}` });
  assert.equal(searchInv.rows.length, 1);
  assert.equal(searchInv.rows[0]?.invoiceNumber, `Q-A-${tag}`);
});