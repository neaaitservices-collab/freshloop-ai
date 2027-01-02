import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/orders/receive-against-order/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import {
  confirmOrderDelivery,
  isReceiveAgainstOrderMigrationPending,
  linkInvoiceToOrder,
  listOpenOrdersForSupplier,
  requestOrderCredits,
} from '@/lib/domains/orders/receiveAgainstOrder';
import { poLineReceiptExternalLogId } from '@/lib/domains/orders/receiveAgainstOrderMath';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function manager(): AuthSessionUser {
  return {
    id: 'receive-order-manager',
    name: 'Jane Doe',
    email: 'jane@store.test',
    role: 'STORE_MANAGER',
    position: 'Staff',
    hourlyRate: null,
  };
}

async function cleanupProduct(productId: string): Promise<void> {
  const deliveries = await prisma.receivingDelivery.findMany({
    where: { catalogProductId: productId },
    select: { id: true },
  });
  const deliveryIds = deliveries.map((row) => row.id);
  await prisma.ledgerIdempotencyKey.deleteMany({
    where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
  });
  await prisma.receivingDisposition.deleteMany({
    where: { externalLogId: { startsWith: 'po-credit:' } },
  });
  await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  await prisma.inventoryLot.deleteMany({ where: { productId } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
}

test('P2022 is treated as a pending receive-against-order migration', () => {
  assert.equal(isReceiveAgainstOrderMigrationPending({ code: 'P2022' }), true);
  assert.equal(isReceiveAgainstOrderMigrationPending(new Error('column received_at does not exist')), true);
  assert.equal(isReceiveAgainstOrderMigrationPending(new Error('other')), false);
});

test('listOpenOrdersForSupplier returns an empty list when the migration is pending', async () => {
  const original = prisma.purchaseOrderEmail.findMany.bind(prisma.purchaseOrderEmail);
  prisma.purchaseOrderEmail.findMany = (async () => {
    const error = new Error('The column `received_at` does not exist');
    (error as { code?: string }).code = 'P2022';
    throw error;
  }) as typeof prisma.purchaseOrderEmail.findMany;
  try {
    const result = await listOpenOrdersForSupplier('supplier-1');
    assert.deepEqual(result, { orders: [], migrationPending: true });
  } finally {
    prisma.purchaseOrderEmail.findMany = original;
  }
});

test('GET receive-against-order refuses a missing supplier and the wrong role', async () => {
  setReceivingStaffTestAuth(async () => ({ ...manager(), role: 'FLOOR_STAFF' }));
  const forbidden = await GET(
    new NextRequest('http://localhost/api/orders/receive-against-order?supplierId=sup-1')
  );
  assert.equal(forbidden.status, 403);

  setReceivingStaffTestAuth(async () => manager());
  const missing = await GET(new NextRequest('http://localhost/api/orders/receive-against-order'));
  assert.equal(missing.status, 400);
  setReceivingStaffTestAuth(null);
});

test(
  'open-order lookup, one-time stock post, invoice link, credit, and OCR double-post guard',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `rao-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const supplier = await prisma.supplier.create({ data: { name: `Farm ${stamp}` } });
    const bananas = await prisma.product.create({
      data: {
        name: `Bananas ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        receiveCaseCost: 12,
        retailPrice: 2,
        standardCost: 12,
      },
    });
    const kale = await prisma.product.create({
      data: {
        name: `Kale ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        receiveCaseCost: 8,
        retailPrice: 2,
        standardCost: 8,
      },
    });
    const order = await prisma.purchaseOrderEmail.create({
      data: {
        supplierId: supplier.id,
        supplierName: supplier.name,
        toEmail: 'buyer@farm.test',
        fromEmail: '',
        subject: 'Purchase order',
        body: `5 cases - Bananas ${stamp}\t${bananas.id}\n2 cases - Kale ${stamp}\t${kale.id}`,
        lineKey: `lines-${stamp}`,
        cycleKey: randomUUID(),
        productIds: [bananas.id, kale.id],
        lineQuantities: { [bananas.id]: 5, [kale.id]: 2 },
        status: 'SENT',
      },
    });
    const draft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: {
          vendorName: supplier.name,
          invoiceNumber: `INV-${stamp}`,
          invoiceDate: '2027-01-08',
          totalAmount: 76,
          departmentBreakdown: { PRODUCE: 76 },
          lines: [
            {
              product_id: bananas.id,
              quantity: 5,
              quantity_kind: 'cases',
              unit_cost: 13,
              line_name: bananas.name,
              department: 'PRODUCE',
              case_pack_size: 1,
              line_confidence: 0.99,
              requires_approval: false,
            },
            {
              product_id: kale.id,
              quantity: 2,
              quantity_kind: 'cases',
              unit_cost: 9,
              line_name: kale.name,
              department: 'PRODUCE',
              case_pack_size: 1,
              line_confidence: 0.99,
              requires_approval: false,
            },
          ],
        },
      },
    });

    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: draft.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { id: order.id } });
      await cleanupProduct(bananas.id);
      await cleanupProduct(kale.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    const listed = await listOpenOrdersForSupplier(supplier.id);
    assert.equal(listed.migrationPending, false);
    assert.equal(listed.orders.length, 1);
    assert.equal(listed.orders[0]?.id, order.id);
    assert.equal(listed.orders[0]?.itemCount, 2);
    assert.equal(listed.orders[0]?.lines[0]?.orderedCases, 5);

    const first = await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [
        { productId: bananas.id, receivedCases: 5 },
        { productId: kale.id, receivedCases: 1 },
      ],
      actorId: 'staff-rao',
      closeWithoutInvoice: true,
    });
    assert.equal(first.alreadyPosted, false);
    assert.equal(first.postedCount, 2);
    assert.equal(first.orderStatus, 'PARTIALLY_RECEIVED');

    const bananaStock = await getCurrentStock(bananas.id);
    const kaleStock = await getCurrentStock(kale.id);
    const bananaDelivery = poLineReceiptExternalLogId(order.id, bananas.id);
    const postedBanana = await prisma.receivingDelivery.findUnique({ where: { id: bananaDelivery } });
    assert.equal(postedBanana?.purchaseOrderId, order.id);
    assert.equal(postedBanana?.casesReceived, 5);

    const retry = await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [
        { productId: bananas.id, receivedCases: 5 },
        { productId: kale.id, receivedCases: 1 },
      ],
      actorId: 'staff-rao',
    });
    assert.equal(retry.alreadyPosted, true);
    assert.equal(retry.postedCount, 0);
    assert.equal(await getCurrentStock(bananas.id), bananaStock);
    assert.equal(await getCurrentStock(kale.id), kaleStock);

    const linked = await linkInvoiceToOrder({
      purchaseOrderId: order.id,
      actorId: 'staff-rao',
      linkedInvoice: {
        ocrDraftId: draft.id,
        invoiceNumber: `INV-${stamp}`,
        invoiceDate: '2027-01-08',
      },
    });
    assert.equal(linked.alreadyPosted, true);
    assert.equal(linked.postedCount, 0);
    assert.equal(await getCurrentStock(bananas.id), bananaStock);
    assert.ok(linked.match.billedNotReceived.some((row) => row.productId === kale.id));

    const stored = await prisma.purchaseOrderEmail.findUnique({
      where: { id: order.id },
      select: { linkedInvoiceNumber: true, linkedInvoiceDate: true, linkedOcrDraftId: true, status: true },
    });
    assert.equal(stored?.linkedInvoiceNumber, `INV-${stamp}`);
    assert.equal(stored?.linkedInvoiceDate, '2027-01-08');
    assert.equal(stored?.linkedOcrDraftId, draft.id);
    assert.equal(stored?.status, 'PARTIALLY_RECEIVED');

    const consumed = await prisma.invoiceOcrDraft.findUnique({
      where: { id: draft.id },
      select: { consumedAt: true },
    });
    assert.ok(consumed?.consumedAt);

    await assert.rejects(
      () =>
        commitInvoiceOcrReceipts({
          staffId: 'staff-rao',
          referenceId: `INV-${stamp}`,
          draftId: draft.id,
          confirmedItems: [
            {
              product_id: bananas.id,
              quantity: 5,
              quantity_kind: 'cases',
              unit_cost: 13,
              line_name: bananas.name,
            },
          ],
        }),
      (error: unknown) =>
        error instanceof InventoryLedgerError &&
        error.statusCode === 409 &&
        error.message.includes('already linked to a received order')
    );
    assert.equal(await getCurrentStock(bananas.id), bananaStock);

    const credits = await requestOrderCredits({ purchaseOrderId: order.id, actorId: 'staff-rao' });
    assert.ok(credits.created >= 1);
    const creditAgain = await requestOrderCredits({ purchaseOrderId: order.id, actorId: 'staff-rao' });
    assert.equal(creditAgain.created, credits.created);
    const disposition = await prisma.receivingDisposition.findFirst({
      where: { itemName: kale.name, reason: 'NOT_RECEIVED', status: 'PENDING_CREDIT' },
    });
    assert.ok(disposition);
    assert.equal(disposition?.creditReason, 'SHORT_SHIPPED');

    const closed = await listOpenOrdersForSupplier(supplier.id);
    assert.equal(closed.orders.length, 0);

    const other = await prisma.purchaseOrderEmail.create({
      data: {
        supplierId: supplier.id,
        supplierName: supplier.name,
        toEmail: 'buyer@farm.test',
        fromEmail: '',
        subject: 'Purchase order',
        body: '1 cases - other',
        lineKey: `other-${stamp}`,
        cycleKey: randomUUID(),
        productIds: [bananas.id],
        lineQuantities: { [bananas.id]: 1 },
        status: 'APPROVED',
      },
    });
    const invoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `VIN-${stamp}`,
        invoiceDate: new Date('2027-01-08'),
        totalAmount: 12,
        departmentBreakdown: { PRODUCE: 12 },
      },
    });
    await prisma.purchaseOrderEmail.update({
      where: { id: order.id },
      data: { linkedVendorInvoiceId: invoice.id },
    });
    await assert.rejects(
      () =>
        linkInvoiceToOrder({
          purchaseOrderId: other.id,
          actorId: 'staff-rao',
          linkedInvoice: { vendorInvoiceId: invoice.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 409
    );
    await prisma.purchaseOrderEmail.delete({ where: { id: other.id } });
    await prisma.vendorInvoice.delete({ where: { id: invoice.id } });
  }
);

async function seedReceiveFixture(stamp: string) {
  const supplier = await prisma.supplier.create({ data: { name: `Farm ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name: `Bananas ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
      receiveCaseCost: 12,
      retailPrice: 2,
      standardCost: 12,
      unitType: 'LBS',
    },
  });
  const order = await prisma.purchaseOrderEmail.create({
    data: {
      supplierId: supplier.id,
      supplierName: supplier.name,
      toEmail: 'buyer@farm.test',
      fromEmail: '',
      subject: 'Purchase order',
      body: `2 cases - ${product.name}\t${product.id}`,
      lineKey: `lines-${stamp}`,
      cycleKey: randomUUID(),
      productIds: [product.id],
      lineQuantities: { [product.id]: 2 },
      status: 'SENT',
    },
  });
  return { supplier, product, order };
}

function draftPayload(supplierName: string, product: { id: string; name: string }, invoiceNumber: string) {
  return {
    vendorName: supplierName,
    invoiceNumber,
    invoiceDate: '2027-01-08',
    totalAmount: 24,
    departmentBreakdown: { PRODUCE: 24 },
    lines: [
      {
        product_id: product.id,
        quantity: 2,
        quantity_kind: 'cases' as const,
        unit_cost: 12,
        line_name: product.name,
        department: 'PRODUCE' as const,
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  };
}

test(
  'invoice commit first then receive order posts stock once',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-inv-first-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const invoiceNumber = `INV-${stamp}`;
    const draft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(supplier.name, product, invoiceNumber),
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: draft.id } });
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { supplierId: supplier.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    await commitInvoiceOcrReceipts({
      staffId: 'staff-rao',
      referenceId: invoiceNumber,
      draftId: draft.id,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: product.id,
          quantity: 2,
          quantity_kind: 'cases',
          unit_cost: 12,
          line_name: product.name,
          department: 'PRODUCE',
          case_pack_size: 1,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber,
        invoiceDate: '2027-01-08',
        totalAmount: 24,
        departmentBreakdown: { PRODUCE: 24 },
      },
    });
    const afterInvoice = await getCurrentStock(product.id);
    assert.ok(afterInvoice > 0);

    const confirmed = await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [{ productId: product.id, receivedCases: 2 }],
      actorId: 'staff-rao',
      linkedInvoice: { ocrDraftId: draft.id, invoiceNumber, invoiceDate: '2027-01-08' },
    });
    assert.equal(confirmed.postedCount, 0);
    assert.equal(await getCurrentStock(product.id), afterInvoice);
  }
);

test(
  'receive order first then invoice commit does not post stock again',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-order-first-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const invoiceNumber = `INV-${stamp}`;
    const draft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(supplier.name, product, invoiceNumber),
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: draft.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { supplierId: supplier.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    const confirmed = await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [{ productId: product.id, receivedCases: 2 }],
      actorId: 'staff-rao',
      linkedInvoice: { ocrDraftId: draft.id, invoiceNumber, invoiceDate: '2027-01-08' },
    });
    assert.equal(confirmed.postedCount, 1);
    const afterOrder = await getCurrentStock(product.id);
    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: { unitType: true, retailPrice: true },
    });
    assert.equal(stored?.unitType, 'LBS');
    assert.equal(stored?.retailPrice, 2);

    await assert.rejects(
      () =>
        commitInvoiceOcrReceipts({
          staffId: 'staff-rao',
          referenceId: invoiceNumber,
          draftId: draft.id,
          actorIsManager: true,
          confirmedItems: [
            {
              product_id: product.id,
              quantity: 2,
              quantity_kind: 'cases',
              unit_cost: 12,
              line_name: product.name,
            },
          ],
          invoiceMeta: {
            vendorName: supplier.name,
            supplierId: supplier.id,
            invoiceNumber,
            invoiceDate: '2027-01-08',
            totalAmount: 24,
            departmentBreakdown: { PRODUCE: 24 },
          },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 409
    );
    await assert.rejects(
      () =>
        commitInvoiceOcrReceipts({
          staffId: 'staff-rao',
          referenceId: invoiceNumber,
          actorIsManager: true,
          confirmedItems: [
            {
              product_id: product.id,
              quantity: 2,
              quantity_kind: 'cases',
              unit_cost: 12,
              line_name: product.name,
            },
          ],
          invoiceMeta: {
            vendorName: supplier.name,
            supplierId: supplier.id,
            invoiceNumber,
            invoiceDate: '2027-01-08',
            totalAmount: 24,
            departmentBreakdown: { PRODUCE: 24 },
          },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 409
    );
    assert.equal(await getCurrentStock(product.id), afterOrder);

    const retry = await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [{ productId: product.id, receivedCases: 2 }],
      actorId: 'staff-rao',
    });
    assert.equal(retry.alreadyPosted, true);
    assert.equal(retry.postedCount, 0);
    assert.equal(await getCurrentStock(product.id), afterOrder);
  }
);

test(
  'cross-supplier and cross-store invoice links are rejected',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-scope-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const other = await prisma.supplier.create({ data: { name: `Other ${stamp}` } });
    const storeA = await prisma.store.create({
      data: { slug: `a-${stamp}`, name: `Store A ${stamp}` },
    });
    const storeB = await prisma.store.create({
      data: { slug: `b-${stamp}`, name: `Store B ${stamp}` },
    });
    const defaultStore = await prisma.store.findFirst({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    await prisma.purchaseOrderEmail.update({
      where: { id: order.id },
      data: { storeId: defaultStore?.id ?? storeA.id },
    });
    const foreignInvoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: other.name,
        supplierId: other.id,
        invoiceNumber: `VIN-${stamp}`,
        invoiceDate: new Date('2027-01-08'),
        totalAmount: 12,
        departmentBreakdown: { PRODUCE: 12 },
        storeId: defaultStore?.id ?? storeA.id,
      },
    });
    const foreignDraft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        storeId: storeB.id === (defaultStore?.id ?? storeA.id) ? storeA.id : storeB.id,
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(supplier.name, product, `INV-${stamp}`),
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: foreignDraft.id } });
      await prisma.vendorInvoice.deleteMany({ where: { id: foreignInvoice.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { supplierId: supplier.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.deleteMany({ where: { id: { in: [supplier.id, other.id] } } });
      await prisma.store.deleteMany({ where: { id: { in: [storeA.id, storeB.id] } } });
    });

    await assert.rejects(
      () =>
        linkInvoiceToOrder({
          purchaseOrderId: order.id,
          actorId: 'staff-rao',
          linkedInvoice: { vendorInvoiceId: foreignInvoice.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.code === 'SUPPLIER_MISMATCH'
    );
    await assert.rejects(
      () =>
        linkInvoiceToOrder({
          purchaseOrderId: order.id,
          actorId: 'staff-rao',
          linkedInvoice: { ocrDraftId: foreignDraft.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 404
    );
  }
);

test(
  'the same supplier invoice cannot be received on two orders',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-dup-inv-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const second = await prisma.purchaseOrderEmail.create({
      data: {
        supplierId: supplier.id,
        supplierName: supplier.name,
        toEmail: 'buyer@farm.test',
        fromEmail: '',
        subject: 'Purchase order',
        body: `2 cases - ${product.name}\t${product.id}`,
        lineKey: `lines-2-${stamp}`,
        cycleKey: randomUUID(),
        productIds: [product.id],
        lineQuantities: { [product.id]: 2 },
        status: 'SENT',
      },
    });
    const invoiceNumber = `INV-${stamp}`;
    const draftA = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(supplier.name, product, invoiceNumber),
      },
    });
    const draftB = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(supplier.name, product, invoiceNumber),
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: { in: [draftA.id, draftB.id] } } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { supplierId: supplier.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [{ productId: product.id, receivedCases: 2 }],
      actorId: 'staff-rao',
      actorIsManager: true,
      linkedInvoice: { ocrDraftId: draftA.id, invoiceNumber: 'CLIENT-OVERRIDE' },
    });
    const stored = await prisma.purchaseOrderEmail.findUnique({
      where: { id: order.id },
      select: { linkedInvoiceNumber: true },
    });
    assert.equal(stored?.linkedInvoiceNumber, invoiceNumber);

    await assert.rejects(
      () =>
        confirmOrderDelivery({
          purchaseOrderId: second.id,
          receivedLines: [{ productId: product.id, receivedCases: 2 }],
          actorId: 'staff-rao',
          actorIsManager: true,
          linkedInvoice: { ocrDraftId: draftB.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.statusCode === 409
    );
  }
);

test(
  'a vendorName-only draft for another supplier is rejected',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-vendor-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const other = await prisma.supplier.create({ data: { name: `Other Vendor ${stamp}` } });
    const draft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: draftPayload(other.name, product, `INV-${stamp}`),
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: draft.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { id: order.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.deleteMany({ where: { id: { in: [supplier.id, other.id] } } });
    });

    await assert.rejects(
      () =>
        linkInvoiceToOrder({
          purchaseOrderId: order.id,
          actorId: 'staff-rao',
          actorIsManager: true,
          linkedInvoice: { ocrDraftId: draft.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.code === 'SUPPLIER_MISMATCH'
    );
  }
);

test(
  'OCR page blockers stop a non-manager and a manager without override',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-gate-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    const draft = await prisma.invoiceOcrDraft.create({
      data: {
        staffId: 'staff-rao',
        expiresAt: new Date(Date.now() + 86_400_000),
        payload: {
          ...draftPayload(supplier.name, product, `INV-${stamp}`),
          pageScanBlockers: ['A page was not read. Retake that page before confirming.'],
        },
      },
    });
    t.after(async () => {
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: draft.id } });
      await prisma.purchaseOrderEmail.deleteMany({ where: { id: order.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });

    await assert.rejects(
      () =>
        confirmOrderDelivery({
          purchaseOrderId: order.id,
          receivedLines: [{ productId: product.id, receivedCases: 2 }],
          actorId: 'staff-clerk',
          actorIsManager: false,
          linkedInvoice: { ocrDraftId: draft.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.code === 'DRAFT_BLOCKED'
    );
    await assert.rejects(
      () =>
        confirmOrderDelivery({
          purchaseOrderId: order.id,
          receivedLines: [{ productId: product.id, receivedCases: 2 }],
          actorId: 'staff-rao',
          actorIsManager: true,
          manualReviewOverride: false,
          linkedInvoice: { ocrDraftId: draft.id },
        }),
      (error: unknown) => error instanceof InventoryLedgerError && error.code === 'DRAFT_BLOCKED'
    );
  }
);

test(
  'receive against order keeps a BUNCH unit type',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }
    const stamp = `rao-bunch-${Date.now()}`;
    const { supplier, product, order } = await seedReceiveFixture(stamp);
    await prisma.product.update({ where: { id: product.id }, data: { unitType: 'BUNCH' } });
    t.after(async () => {
      await prisma.purchaseOrderEmail.deleteMany({ where: { id: order.id } });
      await cleanupProduct(product.id);
      await prisma.supplier.delete({ where: { id: supplier.id } });
    });
    await confirmOrderDelivery({
      purchaseOrderId: order.id,
      receivedLines: [{ productId: product.id, receivedCases: 2 }],
      actorId: 'staff-rao',
      closeWithoutInvoice: true,
    });
    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: { unitType: true },
    });
    assert.equal(stored?.unitType, 'BUNCH');
  }
);

test('POST confirm requires receiving post staff', async () => {
  setReceivingStaffTestAuth(async () => ({ ...manager(), role: 'RECEIVING_CLERK' }));
  const response = await POST(
    new NextRequest('http://localhost/api/orders/receive-against-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'confirm',
        purchaseOrderId: 'po-1',
        receivedLines: [],
      }),
    })
  );
  assert.equal(response.status, 403);
  setReceivingStaffTestAuth(null);
});
