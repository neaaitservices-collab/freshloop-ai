import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as postInvoiceOcr } from '@/app/api/invoice-ocr/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { saveInvoiceOcrDraft } from '@/lib/domains/receiving/invoiceOcrCommit';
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