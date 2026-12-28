import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as postInvoiceOcr } from '@/app/api/invoice-ocr/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { saveInvoiceOcrDraft } from '@/lib/domains/receiving/invoiceOcrCommit';
import { invoiceResultFromStoredDraft } from '@/lib/domains/receiving/openInvoiceScan';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { InventoryLocation } from '@prisma/client';

function request(body: unknown) {
  return new NextRequest('http://localhost:3000/api/invoice-ocr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function wipeReceivingProduct(productId: string) {
  const deliveries = await prisma.receivingDelivery.findMany({
    where: { catalogProductId: productId },
    select: { id: true },
  });
  const deliveryIds = deliveries.map((row) => row.id);
  if (deliveryIds.length > 0) {
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
    });
    await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  }
  await prisma.inventoryLot.deleteMany({ where: { productId } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
}

test('dock credit commit skips stock and opens vendor credit', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-${Date.now()}`;
  const ids: { user?: string; supplier?: string; product?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
    }
    if (ids.supplier) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    if (ids.product) await prisma.product.deleteMany({ where: { id: ids.product } });
  });

  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;
  const product = await prisma.product.create({
    data: {
      name: `Item ${stamp}`,
      department: 'PRODUCE',
      standardCost: 3,
      retailPrice: 5,
      shelfLifeDays: 3,
    },
  });
  ids.product = product.id;

  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-15',
    totalAmount: 12,
    printedSubtotal: 12,
    departmentBreakdown: { PRODUCE: 12 },
    lines: [
      {
        product_id: product.id,
        quantity: 2,
        unit_cost: 3,
        line_name: `Item ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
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
  assert.equal(committed.status, 200);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);
  const disposition = await prisma.receivingDisposition.findFirst({
    where: { externalLogId: `draft:${draft.id}:line:0` },
  });
  assert.ok(disposition);
  assert.equal(disposition?.status, 'PENDING_CREDIT');
});

test('clerk resolveDraft persists dock credit and reopen maps not_received', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-save-${Date.now()}`;
  const ids: { user?: string; supplier?: string; product?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    }
    if (ids.supplier) await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    if (ids.product) await prisma.product.deleteMany({ where: { id: ids.product } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
  });

  const clerk = await prisma.user.create({
    data: {
      name: `Clerk ${stamp}`,
      email: `${stamp}-clerk@example.com`,
      position: 'Receiver',
      role: 'RECEIVING_CLERK',
    },
  });
  ids.user = clerk.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;
  const product = await prisma.product.create({
    data: {
      name: `Item ${stamp}`,
      department: 'PRODUCE',
      standardCost: 3,
      retailPrice: 5,
      shelfLifeDays: 3,
    },
  });
  ids.product = product.id;

  const draft = await saveInvoiceOcrDraft(clerk.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-15',
    totalAmount: 6,
    printedSubtotal: 6,
    departmentBreakdown: { PRODUCE: 6 },
    lines: [
      {
        product_id: product.id,
        quantity: 2,
        unit_cost: 3,
        line_name: `Item ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });
  ids.draft = draft.id;

  setReceivingStaffTestAuth(async () => ({
    id: clerk.id,
    name: clerk.name,
    email: clerk.email,
    role: 'RECEIVING_CLERK',
    position: clerk.position,
    hourlyRate: null,
  }));

  const saved = await readJsonResponse(
    await postInvoiceOcr(
      request({
        resolveDraft: true,
        draftId: draft.id,
        resolutions: { lines: [{ index: 0, not_received: true }] },
      })
    )
  );
  assert.equal(saved.status, 200, String(saved.body.error ?? saved.body));

  const stored = await prisma.invoiceOcrDraft.findUnique({ where: { id: draft.id } });
  assert.ok(stored);
  const restored = invoiceResultFromStoredDraft(stored);
  assert.equal(restored?.lineItems[0]?.not_received, true);

  const cleared = await readJsonResponse(
    await postInvoiceOcr(
      request({
        resolveDraft: true,
        draftId: draft.id,
        resolutions: { lines: [{ index: 0, not_received: false }] },
      })
    )
  );
  assert.equal(cleared.status, 200);
  const storedAfter = await prisma.invoiceOcrDraft.findUnique({ where: { id: draft.id } });
  const restoredAfter = invoiceResultFromStoredDraft(storedAfter!);
  assert.equal(restoredAfter?.lineItems[0]?.not_received, undefined);
});

test('mixed dock credit posts stock only on received lines', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-mix-${Date.now()}`;
  const ids: { user?: string; supplier?: string; draft?: string; products: string[] } = { products: [] };
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
    }
    if (ids.supplier) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    for (const productId of ids.products) {
      await wipeReceivingProduct(productId);
    }
  });

  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;
  const creditProduct = await prisma.product.create({
    data: {
      name: `Credit ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      shelfLifeDays: 2,
    },
  });
  const stockProduct = await prisma.product.create({
    data: {
      name: `Stock ${stamp}`,
      department: 'PRODUCE',
      standardCost: 5,
      retailPrice: 8,
      shelfLifeDays: 2,
    },
  });
  ids.products.push(creditProduct.id, stockProduct.id);

  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-16',
    totalAmount: 16,
    printedSubtotal: 16,
    departmentBreakdown: { PRODUCE: 16 },
    lines: [
      {
        product_id: creditProduct.id,
        quantity: 2,
        unit_cost: 3,
        line_name: `Credit ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
      },
      {
        product_id: stockProduct.id,
        quantity: 2,
        unit_cost: 5,
        line_name: `Stock ${stamp}`,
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
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(committed.status, 200);
  assert.equal(await getCurrentStock(creditProduct.id, InventoryLocation.Retail_Floor), 0);
  assert.equal(await getCurrentStock(stockProduct.id, InventoryLocation.Retail_Floor), 2);
});

test('dock credit without catalog match still commits', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-nocat-${Date.now()}`;
  const ids: { user?: string; supplier?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
      await prisma.invoiceLineItem.deleteMany({
        where: { invoice: { supplierId: ids.supplier } },
      });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    }
    if (ids.supplier) await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
  });

  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;

  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-17',
    totalAmount: 6,
    printedSubtotal: 6,
    departmentBreakdown: { PRODUCE: 6 },
    lines: [
      {
        product_id: '',
        quantity: 2,
        unit_cost: 3,
        line_name: `Unmatched ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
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
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(committed.status, 200);
  const disposition = await prisma.receivingDisposition.findFirst({
    where: { externalLogId: `draft:${draft.id}:line:0` },
  });
  assert.ok(disposition);
});

test('all lines dock credit closes invoice with pending credits per line', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-all-${Date.now()}`;
  const ids: { user?: string; supplier?: string; draft?: string; products: string[] } = { products: [] };
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
    }
    if (ids.supplier) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    for (const productId of ids.products) {
      await wipeReceivingProduct(productId);
    }
  });

  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;
  const a = await prisma.product.create({
    data: { name: `A ${stamp}`, department: 'PRODUCE', standardCost: 1, retailPrice: 2, shelfLifeDays: 1 },
  });
  const b = await prisma.product.create({
    data: { name: `B ${stamp}`, department: 'PRODUCE', standardCost: 2, retailPrice: 3, shelfLifeDays: 1 },
  });
  ids.products.push(a.id, b.id);

  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-18',
    totalAmount: 5,
    printedSubtotal: 5,
    departmentBreakdown: { PRODUCE: 5 },
    lines: [
      {
        product_id: a.id,
        quantity: 1,
        unit_cost: 1,
        line_name: `A ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
      },
      {
        product_id: b.id,
        quantity: 2,
        unit_cost: 2,
        line_name: `B ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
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
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(committed.status, 200);
  assert.equal(await getCurrentStock(a.id, InventoryLocation.Retail_Floor), 0);
  assert.equal(await getCurrentStock(b.id, InventoryLocation.Retail_Floor), 0);
  const dispositions = await prisma.receivingDisposition.findMany({
    where: { externalLogId: { startsWith: `draft:${draft.id}:line:` } },
  });
  assert.equal(dispositions.length, 2);
  assert.ok(dispositions.every((row) => row.status === 'PENDING_CREDIT'));
  const consumed = await prisma.invoiceOcrDraft.findUnique({ where: { id: draft.id } });
  assert.ok(consumed?.consumedAt);
});

test('retried dock credit confirm creates no second disposition or supplier credit', {
  skip: !canRunDbIntegrationTests(),
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dock-retry-${Date.now()}`;
  const ids: { user?: string; supplier?: string; product?: string; draft?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.draft) {
      await prisma.receivingDisposition.deleteMany({
        where: { externalLogId: { startsWith: `draft:${ids.draft}:` } },
      });
    }
    if (ids.supplier) {
      await prisma.supplierActivity.deleteMany({
        where: { supplierId: ids.supplier, type: 'CREDIT', reason: 'SHORT' },
      });
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: ids.supplier } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: ids.supplier } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    if (ids.draft) await prisma.invoiceOcrDraft.deleteMany({ where: { id: ids.draft } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    if (ids.product) await wipeReceivingProduct(ids.product);
  });

  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Sup ${stamp}` } });
  ids.supplier = supplier.id;
  const product = await prisma.product.create({
    data: {
      name: `Item ${stamp}`,
      department: 'PRODUCE',
      standardCost: 3,
      retailPrice: 5,
      shelfLifeDays: 3,
    },
  });
  ids.product = product.id;

  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: `Sup ${stamp}`,
    invoiceNumber: `INV-${stamp}`,
    invoiceDate: '2026-11-15',
    totalAmount: 12,
    printedSubtotal: 12,
    departmentBreakdown: { PRODUCE: 12 },
    lines: [
      {
        product_id: product.id,
        quantity: 2,
        unit_cost: 3,
        line_name: `Item ${stamp}`,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
        not_received: true,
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

  const confirmBody = {
    confirmCommit: true,
    draftId: draft.id,
    supplierId: supplier.id,
  };

  const first = await readJsonResponse(await postInvoiceOcr(request(confirmBody)));
  assert.equal(first.status, 200);

  const dispositionCount = () =>
    prisma.receivingDisposition.count({
      where: { externalLogId: { startsWith: `draft:${draft.id}:line:` } },
    });
  const creditCount = () =>
    prisma.supplierActivity.count({
      where: {
        supplierId: supplier.id,
        type: 'CREDIT',
        reason: 'SHORT',
        invoiceRef: { startsWith: `draft:${draft.id}:line:` },
      },
    });

  assert.equal(await dispositionCount(), 1);
  const disposition = await prisma.receivingDisposition.findFirst({
    where: { externalLogId: `draft:${draft.id}:line:0` },
  });
  assert.ok(disposition);
  assert.equal(disposition?.status, 'PENDING_CREDIT');
  assert.equal(await creditCount(), 1);

  await readJsonResponse(await postInvoiceOcr(request(confirmBody)));

  assert.equal(await dispositionCount(), 1);
  assert.equal(await creditCount(), 1);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 0);
});