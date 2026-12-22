import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation, type Role } from '@prisma/client';
import { POST as postInvoiceOcr } from '@/app/api/invoice-ocr/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { saveInvoiceOcrDraft, type OcrDraftLine } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

const hasDb = canRunDbIntegrationTests();

function request(body: unknown) {
  return new NextRequest('http://localhost:3000/api/invoice-ocr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function asRole(user: { id: string; name: string; email: string; role: Role; position: string }) {
  setReceivingStaffTestAuth(async () => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    position: user.position,
    hourlyRate: null,
  }));
}

function stockLine(name: string, productId: string, unitCost: number, quantity = 2): OcrDraftLine {
  return {
    product_id: productId,
    quantity,
    quantity_kind: 'units',
    unit_cost: unitCost,
    line_name: name,
    department: 'PRODUCE',
    case_pack_size: 1,
    line_confidence: 0.99,
    requires_approval: false,
  };
}

async function wipeSupplier(supplierId: string, names: string[], userIds: string[]) {
  const products = await prisma.product.findMany({
    where: { name: { in: names } },
    select: { id: true },
  });
  const productIds = products.map((row) => row.id);
  const deliveries = await prisma.receivingDelivery.findMany({
    where: {
      OR: [
        { catalogProductId: { in: productIds } },
        { itemName: { in: names } },
      ],
    },
    select: { id: true },
  });
  const deliveryIds = deliveries.map((row) => row.id);
  await prisma.ledgerIdempotencyKey.deleteMany({
    where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
  });
  await prisma.receivingDisposition.deleteMany({
    where: { OR: [{ supplierId }, { itemName: { in: names } }] },
  });
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId } } });
  await prisma.vendorInvoice.deleteMany({ where: { supplierId } });
  await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId } });
  await prisma.invoiceOcrDraft.deleteMany({ where: { staffId: { in: userIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.supplier.deleteMany({ where: { id: supplierId } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

test('a credit line and a negative quantity stay off stock and on the invoice', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `credit-${Date.now()}`;
  const creditName = `Credit bananas ${stamp}`;
  const returnName = `Returned pears ${stamp}`;
  const names = [creditName, returnName];
  const ids: { user?: string; supplier?: string; paid?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.supplier && ids.user) {
      await wipeSupplier(ids.supplier, [...names, `Paid apples ${stamp}`], [ids.user]);
    }
  });

  const user = await prisma.user.create({
    data: {
      name: `Inventory ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Inventory',
      role: 'INVENTORY_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Credit Dock ${stamp}` } });
  ids.supplier = supplier.id;
  const paid = await prisma.product.create({
    data: {
      name: `Paid apples ${stamp}`,
      department: 'PRODUCE',
      standardCost: 4,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  ids.paid = paid.id;
  names.push(paid.name);
  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: supplier.name,
    invoiceNumber: `CR-${stamp}`,
    invoiceDate: '2026-11-02',
    totalAmount: -5,
    printedSubtotal: -5,
    departmentBreakdown: { PRODUCE: -5 },
    lines: [
      stockLine(paid.name, paid.id, 4),
      {
        product_id: '',
        quantity: 1,
        quantity_kind: 'units',
        unit_cost: -3,
        printed_line_total: -3,
        line_name: creditName,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
      {
        product_id: '',
        quantity: -2,
        quantity_kind: 'units',
        unit_cost: 5,
        printed_line_total: -10,
        line_name: returnName,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });

  asRole(user);
  assert.equal(await prisma.inventoryTransaction.count({ where: { productId: paid.id } }), 0);
  const committed = await readJsonResponse(
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(committed.status, 200, String(committed.body.error ?? committed.body));
  assert.equal(committed.body.transactionsCreated, 1);
  assert.equal(await getCurrentStock(paid.id, InventoryLocation.Retail_Floor), 2);

  const creditProducts = await prisma.product.findMany({
    where: { name: { in: [creditName, returnName] } },
    select: { id: true },
  });
  assert.equal(creditProducts.length, 0);
  const movement = await prisma.inventoryTransaction.findMany({ where: { productId: paid.id } });
  assert.equal(movement.length, 1);
  assert.equal(movement[0]?.fromLocation, InventoryLocation.External_Vendor);
  assert.equal(movement[0]?.toLocation, InventoryLocation.Retail_Floor);
  assert.equal(movement[0]?.qtyChange, 2);
  assert.equal(movement[0]?.transactionType, 'Receive');
  assert.equal(
    await prisma.receivingDisposition.count({ where: { itemName: { in: [creditName, returnName] } } }),
    0
  );

  const lines = await prisma.invoiceLineItem.findMany({
    where: { invoice: { supplierId: supplier.id } },
    select: { name: true, quantity: true, unitCost: true, totalCost: true },
    orderBy: { name: 'asc' },
  });
  const credit = lines.find((row) => row.name === creditName);
  const returned = lines.find((row) => row.name === returnName);
  assert.equal(credit?.quantity, 1);
  assert.equal(credit?.unitCost, -3);
  assert.equal(credit?.totalCost, -3);
  assert.equal(returned?.quantity, -2);
  assert.equal(returned?.unitCost, 5);
  assert.equal(returned?.totalCost, -10);
  const sum = Number(lines.reduce((total, row) => total + row.totalCost, 0).toFixed(2));
  assert.equal(sum, -5);
});

test('a $0 line with a positive printed total blocks confirm', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `misread-${Date.now()}`;
  const names = [`Corn chips ${stamp}`, `Paid apples ${stamp}`];
  const ids: { user?: string; supplier?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.supplier && ids.user) await wipeSupplier(ids.supplier, names, [ids.user]);
  });

  const user = await prisma.user.create({
    data: {
      name: `Inventory ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Inventory',
      role: 'INVENTORY_MANAGER',
    },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `Misread Dock ${stamp}` } });
  ids.supplier = supplier.id;
  const paid = await prisma.product.create({
    data: {
      name: names[1]!,
      department: 'PRODUCE',
      standardCost: 4,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: supplier.name,
    invoiceNumber: `1259978-${stamp}`,
    invoiceDate: '2026-11-20',
    totalAmount: 156.2,
    printedSubtotal: 156.2,
    departmentBreakdown: { PRODUCE: 156.2 },
    lines: [
      stockLine(paid.name, paid.id, 4),
      {
        product_id: '',
        quantity: 2,
        quantity_kind: 'units',
        unit_cost: 0,
        printed_line_total: 148.2,
        line_total_mismatch: true,
        line_total_note: 'Line 5 unit cost 0.00 × 2 = 0.00; printed total 148.20 (gap 148.20).',
        line_name: names[0],
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });

  asRole(user);
  const blocked = await readJsonResponse(
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(blocked.status, 409);
  assert.match(String(blocked.body.error ?? ''), /148\.20|unit price/i);
  assert.equal(await getCurrentStock(paid.id, InventoryLocation.Retail_Floor), 0);
  assert.equal(await prisma.inventoryTransaction.count({ where: { productId: paid.id } }), 0);
  assert.equal(await prisma.vendorInvoice.count({ where: { supplierId: supplier.id } }), 0);
  assert.equal(await prisma.product.count({ where: { name: names[0] } }), 0);
});

test('a manager can mark a $0 misread not stocked, and a clerk gets 409', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `notstock-${Date.now()}`;
  const chipName = `Corn chips ${stamp}`;
  const names = [chipName, `Paid apples ${stamp}`];
  const ids: { clerk?: string; manager?: string; supplier?: string } = {};
  const reason = 'OCR read the unit price as zero';
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.supplier) {
      await wipeSupplier(ids.supplier, names, [ids.clerk, ids.manager].filter((id): id is string => Boolean(id)));
    }
  });

  const clerk = await prisma.user.create({
    data: { name: `Clerk ${stamp}`, email: `clerk-${stamp}@example.com`, position: 'Receiver', role: 'RECEIVING_CLERK' },
  });
  const manager = await prisma.user.create({
    data: { name: `Manager ${stamp}`, email: `mgr-${stamp}@example.com`, position: 'Manager', role: 'STORE_MANAGER' },
  });
  ids.clerk = clerk.id;
  ids.manager = manager.id;
  const supplier = await prisma.supplier.create({ data: { name: `Manager Dock ${stamp}` } });
  ids.supplier = supplier.id;
  const paid = await prisma.product.create({
    data: {
      name: names[1]!,
      department: 'PRODUCE',
      standardCost: 4,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  const draft = await saveInvoiceOcrDraft(manager.id, {
    vendorName: supplier.name,
    invoiceNumber: `NS-${stamp}`,
    invoiceDate: '2026-11-20',
    totalAmount: 156.2,
    printedSubtotal: 156.2,
    departmentBreakdown: { PRODUCE: 156.2 },
    lines: [
      stockLine(paid.name, paid.id, 4),
      {
        product_id: '',
        quantity: 2,
        quantity_kind: 'units',
        unit_cost: 0,
        printed_line_total: 148.2,
        line_total_mismatch: true,
        line_total_note: 'Line 5 unit cost 0.00 × 2 = 0.00; printed total 148.20 (gap 148.20).',
        line_name: chipName,
        department: 'PRODUCE',
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });
  const resolutions = {
    lines: [{ index: 1, not_stocked: true, not_stocked_reason: `  ${reason}  ` }],
  };

  asRole(clerk);
  const denied = await readJsonResponse(
    await postInvoiceOcr(
      request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id, resolutions })
    )
  );
  assert.equal(denied.status, 403);
  assert.match(String(denied.body.error ?? ''), /inventory manager/i);
  assert.equal(await getCurrentStock(paid.id, InventoryLocation.Retail_Floor), 0);
  assert.equal(await prisma.vendorInvoice.count({ where: { supplierId: supplier.id } }), 0);

  asRole(manager);
  const saved = await readJsonResponse(
    await postInvoiceOcr(request({ resolveDraft: true, draftId: draft.id, resolutions }))
  );
  assert.equal(saved.status, 200, String(saved.body.error ?? saved.body.blockers ?? ''));
  const committed = await readJsonResponse(
    await postInvoiceOcr(request({ confirmCommit: true, draftId: draft.id, supplierId: supplier.id }))
  );
  assert.equal(committed.status, 200, String(committed.body.error ?? committed.body));
  assert.equal(await getCurrentStock(paid.id, InventoryLocation.Retail_Floor), 2);
  assert.equal(await prisma.product.count({ where: { name: chipName } }), 0);
  const movement = await prisma.inventoryTransaction.findMany({ where: { productId: paid.id } });
  assert.equal(movement.length, 1);
  assert.equal(movement[0]?.fromLocation, InventoryLocation.External_Vendor);
  assert.equal(movement[0]?.toLocation, InventoryLocation.Retail_Floor);

  const invoice = await prisma.vendorInvoice.findFirst({
    where: { supplierId: supplier.id },
    select: { rawOcrJson: true, invoiceLineItems: { select: { name: true, quantity: true, unitCost: true, totalCost: true } } },
  });
  const raw = invoice?.rawOcrJson;
  const records =
    raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { notStockedLines?: unknown }).notStockedLines)
      ? (raw as { notStockedLines: Array<{ reason?: unknown }> }).notStockedLines
      : [];
  assert.equal(records[0]?.reason, reason);
  const chips = invoice?.invoiceLineItems.find((row) => row.name === chipName);
  assert.equal(chips?.quantity, 2);
  assert.equal(chips?.unitCost, 0);
  assert.equal(chips?.totalCost, 148.2);
});

test('a new supplier with one $0 line still receives the priced lines', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `newzero-${Date.now()}`;
  const beer = `Harvest lager ${stamp}`;
  const zeroName = `Sample greens ${stamp}`;
  const names = [beer, zeroName];
  const ids: { user?: string; supplier?: string } = {};
  t.after(async () => {
    setReceivingStaffTestAuth(null);
    if (ids.supplier && ids.user) await wipeSupplier(ids.supplier, names, [ids.user]);
  });

  const user = await prisma.user.create({
    data: { name: `Manager ${stamp}`, email: `${stamp}@example.com`, position: 'Manager', role: 'STORE_MANAGER' },
  });
  ids.user = user.id;
  const supplier = await prisma.supplier.create({ data: { name: `New Dock ${stamp}` } });
  ids.supplier = supplier.id;
  const draft = await saveInvoiceOcrDraft(user.id, {
    vendorName: supplier.name,
    invoiceNumber: `NZ-${stamp}`,
    invoiceDate: '2026-11-21',
    totalAmount: 18,
    printedSubtotal: 18,
    departmentBreakdown: { PRODUCE: 18 },
    lines: [
      {
        product_id: '',
        create_new: true,
        quantity: 2,
        quantity_kind: 'units',
        unit_cost: 9,
        line_name: beer,
        department: 'PRODUCE',
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
      },
      {
        product_id: '',
        create_new: true,
        quantity: 1,
        quantity_kind: 'units',
        unit_cost: 0,
        printed_line_total: 0,
        line_name: zeroName,
        department: 'PRODUCE',
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });

  asRole(user);
  assert.equal(await prisma.product.count({ where: { name: { in: names } } }), 0);
  const committed = await readJsonResponse(
    await postInvoiceOcr(
      request({
        confirmCommit: true,
        draftId: draft.id,
        supplierId: supplier.id,
        resolutions: {
          lines: [
            { index: 0, create_new: true, unit_cost: 9, line_name: beer, case_pack_size: 1 },
            { index: 1, create_new: true, unit_cost: 0, line_name: zeroName },
          ],
        },
      })
    )
  );
  assert.equal(committed.status, 200, String(committed.body.error ?? committed.body));
  assert.equal(committed.body.transactionsCreated, 1);
  const created = await prisma.product.findMany({ where: { name: { in: names } }, select: { id: true, name: true } });
  assert.deepEqual(created.map((row) => row.name), [beer]);
  const beerId = created[0]?.id ?? '';
  assert.equal(await getCurrentStock(beerId, InventoryLocation.Retail_Floor), 2);
  const movement = await prisma.inventoryTransaction.findMany({ where: { productId: beerId } });
  assert.equal(movement.length, 1);
  assert.equal(movement[0]?.fromLocation, InventoryLocation.External_Vendor);
  assert.equal(movement[0]?.toLocation, InventoryLocation.Retail_Floor);
  const lines = await prisma.invoiceLineItem.findMany({
    where: { invoice: { supplierId: supplier.id } },
    select: { name: true, unitCost: true, totalCost: true },
  });
  assert.equal(lines.find((row) => row.name === zeroName)?.unitCost, 0);
  assert.equal(lines.find((row) => row.name === zeroName)?.totalCost, 0);
  assert.equal(lines.find((row) => row.name === beer)?.totalCost, 18);
});
