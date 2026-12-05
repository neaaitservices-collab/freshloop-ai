import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation } from '@prisma/client';
import { POST as postInvoiceOcr } from '@/app/api/invoice-ocr/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { saveInvoiceOcrDraft } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests, isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function request(body: unknown) {
  return new NextRequest('http://localhost:3000/api/invoice-ocr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('price-jump commit runs only against the freshloop_ci database', () => {
  const ci = 'postgresql://ci:ci@127.0.0.1:5432/freshloop_ci?schema=public';
  assert.equal(isFreshloopCiTestDatabase(ci, undefined), true);
  assert.equal(isFreshloopCiTestDatabase(ci, '0'), false);
  assert.equal(isFreshloopCiTestDatabase('postgresql://u:p@127.0.0.1:5432/freshloop', undefined), false);
  assert.equal(isFreshloopCiTestDatabase('', undefined), false);
});

test('a manager override commits a price-jump draft with matching totals', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `jump-${Date.now()}`;
  const ids: { user?: string; supplier?: string; product?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    const productId = ids.product;
    if (productId) {
      const deliveries = await prisma.receivingDelivery.findMany({
        where: { catalogProductId: productId },
        select: { id: true },
      });
      const deliveryIds = deliveries.map((row) => row.id);
      await prisma.ledgerIdempotencyKey.deleteMany({
        where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
      });
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
      await prisma.inventoryLot.deleteMany({ where: { productId } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId } });
    }
    if (ids.supplier) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) {
      await prisma.invoiceOcrDraft.deleteMany({ where: { staffId: ids.user } });
      await prisma.user.deleteMany({ where: { id: ids.user } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
  });

  const user = await prisma.user.create({
    data: {
      name: `Manager ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Jump Supplier ${stamp}` } });
  ids.supplier = supplier.id;
  const product = await prisma.product.create({
    data: {
      name: `Bananas ${stamp}`,
      department: 'PRODUCE',
      standardCost: 5,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  ids.product = product.id;
  const invoiceNumber = `INV-${stamp}`;
  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Jump Supplier ${stamp}`,
    invoiceNumber,
    invoiceDate: '2026-11-13',
    totalAmount: 10,
    printedSubtotal: 10,
    departmentBreakdown: { PRODUCE: 10 },
    lines: [
      {
        product_id: product.id,
        quantity: 2,
        quantity_kind: 'units',
        unit_cost: 5,
        line_name: `Bananas ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.96,
        requires_approval: true,
      },
    ],
  });
  ids.draft = draft.id;

  const asRole = (role: 'RECEIVING_CLERK' | 'STORE_MANAGER') => {
    setReceivingStaffTestAuth(async () => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role,
      position: user.position,
      hourlyRate: null,
    }));
  };

  asRole('RECEIVING_CLERK');
  const blocked = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
      })
    )
  );
  assert.equal(blocked.status, 409);
  assert.match(String(blocked.body.error ?? ''), /cost_guardrail/);
  const blockedReasons = blocked.body.blockers;
  assert.equal(Array.isArray(blockedReasons) && blockedReasons.some((row) => /cost_guardrail/.test(String(row))), true);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);
  const stillOpen = await prisma.invoiceOcrDraft.findUnique({
    where: { id: draft.id },
    select: { consumedAt: true },
  });
  assert.equal(stillOpen?.consumedAt, null);

  const clerkOverride = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        manualReviewOverride: true,
        priceOverrideAuditNote: 'Clerk note cannot approve this cost.',
      })
    )
  );
  assert.equal(clerkOverride.status, 409);
  assert.match(String(clerkOverride.body.error ?? ''), /cost_guardrail/);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);

  asRole('STORE_MANAGER');
  const committed = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        manualReviewOverride: true,
        priceOverrideAuditNote: 'Manager confirmed the scanned case cost.',
      })
    )
  );
  assert.equal(committed.status, 200);
  assert.equal(committed.body.committed, true);
  assert.equal(committed.body.transactionsCreated, 1);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 2);
  const stored = await prisma.invoiceOcrDraft.findUnique({
    where: { id: draft.id },
    select: { consumedAt: true },
  });
  assert.ok(stored?.consumedAt);
});

test('a case-cost jump from 5 to 6 needs a manager note', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `jump6-${Date.now()}`;
  const note = 'Approved the six dollar case.';
  const ids: { user?: string; supplier?: string; product?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    const productId = ids.product;
    if (productId) {
      const deliveries = await prisma.receivingDelivery.findMany({
        where: { catalogProductId: productId },
        select: { id: true },
      });
      const deliveryIds = deliveries.map((row) => row.id);
      await prisma.ledgerIdempotencyKey.deleteMany({
        where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
      });
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
      await prisma.inventoryLot.deleteMany({ where: { productId } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId } });
    }
    if (ids.supplier) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) {
      await prisma.invoiceOcrDraft.deleteMany({ where: { staffId: ids.user } });
      await prisma.user.deleteMany({ where: { id: ids.user } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
  });

  const user = await prisma.user.create({
    data: {
      name: `Manager ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Jump Supplier ${stamp}` } });
  ids.supplier = supplier.id;
  const product = await prisma.product.create({
    data: {
      name: `Bananas ${stamp}`,
      department: 'PRODUCE',
      standardCost: 5,
      receiveCaseCost: 5,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  ids.product = product.id;
  const invoiceNumber = `INV-${stamp}`;
  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Jump Supplier ${stamp}`,
    invoiceNumber,
    invoiceDate: '2026-11-14',
    totalAmount: 6,
    printedSubtotal: 6,
    departmentBreakdown: { PRODUCE: 6 },
    lines: [
      {
        product_id: product.id,
        quantity: 1,
        quantity_kind: 'units',
        unit_cost: 6,
        case_pack_size: 1,
        line_name: `Bananas ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });
  ids.draft = draft.id;

  const asRole = (role: 'RECEIVING_CLERK' | 'STORE_MANAGER') => {
    setReceivingStaffTestAuth(async () => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role,
      position: user.position,
      hourlyRate: null,
    }));
  };

  asRole('STORE_MANAGER');
  const missingNote = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        manualReviewOverride: true,
      })
    )
  );
  assert.equal(missingNote.status, 400);
  assert.match(String(missingNote.body.error ?? ''), /priceOverrideAuditNote: A price override requires an audit note\./);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);

  asRole('RECEIVING_CLERK');
  const clerk = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        manualReviewOverride: true,
        priceOverrideAuditNote: note,
      })
    )
  );
  assert.equal(clerk.status, 409);
  assert.equal(clerk.body.code, 'PRICE_CHANGE_GUARD');
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);

  asRole('STORE_MANAGER');
  const committed = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        manualReviewOverride: true,
        priceOverrideAuditNote: note,
      })
    )
  );
  assert.equal(committed.status, 200);
  assert.equal(committed.body.committed, true);
  assert.equal(committed.body.transactionsCreated, 1);
  const receipt = await prisma.inventoryTransaction.findFirst({
    where: { productId: product.id, transactionType: 'Receive' },
    select: { notes: true },
  });
  assert.match(receipt?.notes ?? '', new RegExp(note));
});

async function cleanupCommitFixture(ids: {
  user?: string;
  supplier?: string;
  products?: string[];
  names?: string[];
  draft?: string;
}) {
  setReceivingStaffTestAuth(null);
  const named = ids.names?.length
    ? await prisma.product.findMany({ where: { name: { in: ids.names } }, select: { id: true } })
    : [];
  const productIds = [...new Set([...(ids.products ?? []), ...named.map((row) => row.id)])];
  if (productIds.length) {
    const deliveries = await prisma.receivingDelivery.findMany({
      where: { catalogProductId: { in: productIds } },
      select: { id: true },
    });
    const deliveryIds = deliveries.map((row) => row.id);
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
    });
    await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.supplierProductMatch.deleteMany({ where: { productId: { in: productIds } } });
  }
  if (ids.supplier) {
    await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
    await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
    await prisma.supplierProductMatch.deleteMany({ where: { supplierId: ids.supplier } });
    await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
  }
  if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
  if (ids.user) {
    await prisma.invoiceOcrDraft.deleteMany({ where: { staffId: ids.user } });
    await prisma.user.deleteMany({ where: { id: ids.user } });
  }
  if (productIds.length) await prisma.product.deleteMany({ where: { id: { in: productIds } } });
}

test(
  'a new-supplier commit with no prior cost succeeds without a note or override flag',
  { skip: !canRunDbIntegrationTests() },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `newsup-${Date.now()}`;
    const lineName = `Jonluca bananas ${stamp}`;
    const ids: { user?: string; supplier?: string; draft?: string } = {};
    t.after(() => cleanupCommitFixture({ ...ids, names: [lineName] }));

    const user = await prisma.user.create({
      data: {
        name: `Manager ${stamp}`,
        email: `${stamp}@example.com`,
        position: 'Receiver',
        role: 'STORE_MANAGER',
      },
    });
    ids.user = user.id;
    const supplier = await prisma.supplier.create({ data: { name: `JONLUCA NEAL ${stamp}` } });
    ids.supplier = supplier.id;
    const draft = await saveInvoiceOcrDraft(user.id, {
      vendorName: supplier.name,
      invoiceNumber: `1259978-${stamp}`,
      invoiceDate: '2026-11-20',
      totalAmount: 1945.55,
      printedSubtotal: 1945.55,
      pageScanReviewFlags: ['Invoice subtotal 1945.55 does not match the line sum 20.00.'],
      departmentBreakdown: { PRODUCE: 20 },
      lines: [
        {
          product_id: '',
          create_new: true,
          quantity: 2,
          quantity_kind: 'units',
          unit_cost: 10,
          case_pack_size: 1,
          line_name: lineName,
          department: 'PRODUCE',
          line_confidence: 0.99,
          requires_approval: false,
          line_total_mismatch: true,
        },
      ],
    });
    ids.draft = draft.id;

    setReceivingStaffTestAuth(async () => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role: 'STORE_MANAGER',
      position: user.position,
      hourlyRate: null,
    }));

    const committed = await readJsonResponse(
      await postInvoiceOcr(
        request({
          confirmCommit: true,
          draftId: draft.id,
          supplierId: supplier.id,
        })
      )
    );
    assert.equal(committed.status, 200, String(committed.body.error ?? committed.body));
    assert.equal(committed.body.committed, true);
    const product = await prisma.product.findFirst({ where: { name: lineName }, select: { id: true } });
    assert.ok(product);
    assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 2);
  }
);

test(
  'a zero or null prior receive cost commits without a price override',
  { skip: !canRunDbIntegrationTests() },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `noprior-${Date.now()}`;
    const ids: { user?: string; supplier?: string; products?: string[]; draft?: string } = {};
    t.after(() => cleanupCommitFixture(ids));

    const user = await prisma.user.create({
      data: {
        name: `Manager ${stamp}`,
        email: `${stamp}@example.com`,
        position: 'Receiver',
        role: 'STORE_MANAGER',
      },
    });
    ids.user = user.id;
    const supplier = await prisma.supplier.create({ data: { name: `Empty Cost ${stamp}` } });
    ids.supplier = supplier.id;
    const nullCost = await prisma.product.create({
      data: {
        name: `Null cost ${stamp}`,
        department: 'PRODUCE',
        standardCost: 4,
        receiveCaseCost: null,
        retailPrice: 8,
        shelfLifeDays: 4,
      },
    });
    const zeroCost = await prisma.product.create({
      data: {
        name: `Zero cost ${stamp}`,
        department: 'PRODUCE',
        standardCost: 4,
        receiveCaseCost: 0,
        retailPrice: 8,
        shelfLifeDays: 4,
      },
    });
    ids.products = [nullCost.id, zeroCost.id];
    const draft = await saveInvoiceOcrDraft(user.id, {
      vendorName: supplier.name,
      invoiceNumber: `INV-${stamp}`,
      invoiceDate: '2026-11-21',
      totalAmount: 24,
      printedSubtotal: 24,
      departmentBreakdown: { PRODUCE: 24 },
      lines: [
        {
          product_id: nullCost.id,
          quantity: 1,
          quantity_kind: 'units',
          unit_cost: 12,
          case_pack_size: 1,
          line_name: nullCost.name,
          department: 'PRODUCE',
          line_confidence: 0.99,
          requires_approval: false,
        },
        {
          product_id: zeroCost.id,
          quantity: 1,
          quantity_kind: 'units',
          unit_cost: 12,
          case_pack_size: 1,
          line_name: zeroCost.name,
          department: 'PRODUCE',
          line_confidence: 0.99,
          requires_approval: false,
        },
      ],
    });
    ids.draft = draft.id;

    setReceivingStaffTestAuth(async () => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role: 'STORE_MANAGER',
      position: user.position,
      hourlyRate: null,
    }));

    const committed = await readJsonResponse(
      await postInvoiceOcr(
        request({
          confirmCommit: true,
          draftId: draft.id,
          supplierId: supplier.id,
        })
      )
    );
    assert.equal(committed.status, 200, String(committed.body.error ?? committed.body));
    assert.equal(committed.body.committed, true);
    assert.equal(committed.body.transactionsCreated, 2);
    assert.equal(await getCurrentStock(nullCost.id, InventoryLocation.Retail_Floor), 1);
    assert.equal(await getCurrentStock(zeroCost.id, InventoryLocation.Retail_Floor), 1);
  }
);
