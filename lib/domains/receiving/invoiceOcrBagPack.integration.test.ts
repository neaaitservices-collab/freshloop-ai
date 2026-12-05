import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { buildStockLevel, getStockLevel } from '@/lib/domains/inventory/stock';
import {
  buildAuthoritativeOcrDraft,
  type AuditedDraftSourceLine,
} from '@/lib/domains/receiving/invoiceOcrDraft';
import { commitInvoiceOcrReceipts, saveInvoiceOcrDraft } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { roundCad } from '@/lib/utils/money';

const hasDb = canRunDbIntegrationTests();

test('a confirmed bag line posts the printed pack as sellable pounds', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  // Digits are stripped by catalog name normalization, so a Date.now() suffix
  // collapses every bag line onto one shared product row. Letters stay unique.
  let token = '';
  while (token.length < 12) token += randomUUID().replace(/[0-9]/g, '');
  token = token.slice(0, 12);
  const name = `${token} 10LB CANDY CANE BEETS`;
  const supplierCode = `BP${token.slice(0, 8).toUpperCase()}`;
  const supplier = await prisma.supplier.create({ data: { name: `Dock ${token}` } });
  const staffId = `staff-${token}`;
  const invoiceNumber = `BAG-${token}`;
  const source: AuditedDraftSourceLine = {
    item_name: name,
    product_id: '',
    quantity: 1,
    unit: 'BAG',
    unit_cost: 14,
    department: 'PRODUCE',
    case_pack_size: 10,
    line_confidence: 0.95,
    requires_approval: false,
  };
  const draftPayload = buildAuthoritativeOcrDraft({
    vendorName: supplier.name,
    invoiceNumber,
    invoiceDate: '2026-11-17',
    totalAmount: 14,
    departmentBreakdown: { PRODUCE: 14 },
    lines: [source],
  });
  const line = draftPayload.lines[0];
  assert.ok(line);
  assert.equal(line.quantity_kind, 'cases');
  assert.equal(line.unit || (line.quantity_kind === 'cases' ? 'cases' : 'units'), 'cases');
  assert.equal(await prisma.product.count({ where: { name } }), 0);

  const created: { productId: string } = { productId: '' };
  t.after(async () => {
    const productId = created.productId;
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
      await prisma.supplierProductMatch.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.invoiceOcrDraft.deleteMany({ where: { staffId } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
  });

  const draft = await saveInvoiceOcrDraft(staffId, draftPayload);
  const committed = await commitInvoiceOcrReceipts({
    staffId,
    referenceId: invoiceNumber,
    draftId: draft.id,
    actorIsManager: true,
    confirmedItems: [
      {
        product_id: '',
        create_new: true,
        quantity: line.quantity,
        quantity_kind: line.quantity_kind,
        unit_cost: line.unit_cost,
        line_name: line.line_name,
        department: 'PRODUCE',
        case_pack_size: line.case_pack_size,
        line_confidence: line.line_confidence,
        supplier_code: supplierCode,
      },
    ],
    invoiceMeta: {
      vendorName: supplier.name,
      supplierId: supplier.id,
      invoiceNumber,
      invoiceDate: '2026-11-17',
      totalAmount: 14,
      departmentBreakdown: { PRODUCE: 14 },
    },
  });

  const receipt = committed.receipts[0];
  assert.ok(receipt);
  const productId = receipt.productId;
  created.productId = productId;

  assert.equal(committed.transactionsCreated, 1);
  assert.equal(receipt.unitsAdded, 10);
  assert.equal(receipt.onHand, 10);
  const stored = await prisma.product.findUnique({
    where: { id: productId },
    select: { casePackSize: true, receivePackSize: true, standardCost: true },
  });
  assert.equal(stored?.casePackSize, 10);
  assert.equal(stored?.receivePackSize, 10);
  assert.equal(roundCad(stored?.standardCost ?? 0), roundCad(1.4));

  const level = await getStockLevel(productId);
  const rebuilt = buildStockLevel({
    productId: level.productId,
    name: level.name,
    supplier: level.supplier,
    unitType: level.unitType,
    casePackSize: 10,
    receivePackSize: 10,
    splitFactor: 1,
    unitCost: level.unitCost,
    onHand: level.onHand,
  });
  assert.equal(rebuilt.onHand, 10);
  assert.equal(rebuilt.onHandCases.toFixed(2), '1.00');
  assert.equal(roundCad(rebuilt.unitCost), roundCad(1.4));
  assert.equal(level.onHand, 10);
  assert.equal(level.onHandCases.toFixed(2), '1.00');
});
