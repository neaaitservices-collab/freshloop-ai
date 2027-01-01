import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { getStockLevel } from '@/lib/domains/inventory/stock';
import { computeCaseCostChange } from '@/lib/domains/inventory/caseCostChange';
import {
  currentDisplayCaseCost,
  loadPreviousCaseCosts,
  previousCaseCostsFromReceiptRows,
} from '@/lib/domains/inventory/previousCaseCost';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { roundCad } from '@/lib/utils/money';

test('groups receipts newest first and picks the previous case cost per product', () => {
  const previous = previousCaseCostsFromReceiptRows(
    ['grape', 'berry', 'plain'],
    [
      {
        id: 'g3',
        productId: 'grape',
        timestamp: '2027-01-03T00:00:00.000Z',
        unitCostAtTime: 1.3125,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'g1',
        productId: 'grape',
        timestamp: '2027-01-01T00:00:00.000Z',
        unitCostAtTime: 1.21875,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'g2',
        productId: 'grape',
        timestamp: '2027-01-02T00:00:00.000Z',
        unitCostAtTime: 1.3125,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'b1',
        productId: 'berry',
        timestamp: '2027-01-02T00:00:00.000Z',
        unitCostAtTime: 4.125,
        qtyChange: 8,
        qtyCases: 1,
      },
      {
        id: 'b0',
        productId: 'berry',
        timestamp: '2027-01-01T00:00:00.000Z',
        unitCostAtTime: 4.375,
        qtyChange: 8,
        qtyCases: 1,
      },
    ],
    new Map<string, number | null>([
      ['grape', 42],
      ['berry', 33],
      ['plain', 20],
    ])
  );

  assert.equal(previous.get('grape'), 39);
  assert.equal(previous.get('berry'), 35);
  assert.equal(previous.get('plain'), null);
});

test('previousCaseCost loader reads every product in one query', () => {
  const source = readFileSync('lib/domains/inventory/previousCaseCost.ts', 'utf8');
  const queryCount = source.split('prisma.$queryRaw').length - 1;
  assert.equal(queryCount, 1);
  assert.equal(source.includes('prisma.inventoryTransaction.findMany'), false);
  assert.equal(source.includes('for (const productId of productIds) {\n    const rows = await'), false);
  assert.match(source, /ROW_NUMBER\(\) OVER/);
  assert.match(source, /PARTITION BY t\."Product_ID"/);
  assert.match(source, /ranked\.rn <= /);
  assert.match(source, /Prisma\.join\(productIds\)/);
  assert.match(source, /LEFT JOIN receiving_deliveries d ON d\.transaction_id = t\.id/);
  assert.match(source, /original_unit_abbrev/);
});

const hasDb = canRunDbIntegrationTests();

function letterToken(): string {
  let token = '';
  while (token.length < 12) token += randomUUID().replace(/[0-9]/g, '');
  return token.slice(0, 12);
}

test(
  'a weighed lb receipt after a $16 case receipt does not create a false case-cost change',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const token = letterToken();
    const name = `CASE CARROTS ${token}`;
    const supplier = await prisma.supplier.create({ data: { name: `Weighed cost ${token}` } });
    const staffId = `staff-${token}`;
    const product = await prisma.product.create({
      data: {
        name,
        department: 'PRODUCE',
        casePackSize: 10,
        receivePackSize: 10,
        splitFactor: 1,
        standardCost: 1.6,
        receiveCaseCost: 16,
        packMeasureUnit: 'case',
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });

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
      await prisma.product.delete({ where: { id: product.id } });
      await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId: supplier.id } } });
      await prisma.vendorInvoice.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId: supplier.id } });
      await prisma.supplier.deleteMany({ where: { id: supplier.id } });
    });

    await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `case-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: product.id,
          create_new: false,
          quantity: 1,
          quantity_kind: 'cases',
          unit: 'CASE',
          unit_cost: 16,
          line_name: name,
          department: 'PRODUCE',
          case_pack_size: 10,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `CASE-${token}`,
        invoiceDate: '2026-12-30',
        totalAmount: 16,
        departmentBreakdown: { PRODUCE: 16 },
      },
    });

    await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `lb-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: product.id,
          create_new: false,
          quantity: 5.73,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: name,
          department: 'PRODUCE',
          case_pack_size: 10,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `LB-${token}`,
        invoiceDate: '2026-12-31',
        totalAmount: 11.35,
        departmentBreakdown: { PRODUCE: 11.35 },
      },
    });

    const weighedDelivery = await prisma.receivingDelivery.findFirst({
      where: { catalogProductId: product.id, originalUnitAbbrev: 'LBS' },
      select: { transactionId: true, originalUnitAbbrev: true },
    });
    assert.equal(weighedDelivery?.originalUnitAbbrev, 'LBS');
    const weighedTx = weighedDelivery?.transactionId
      ? await prisma.inventoryTransaction.findUnique({
          where: { id: weighedDelivery.transactionId },
          select: { snapshotPackUnit: true },
        })
      : null;
    assert.notEqual(weighedTx?.snapshotPackUnit?.toUpperCase(), 'LBS');

    const level = await getStockLevel(product.id);
    assert.equal(roundCad(level.receiveCaseCost ?? 0), 16);
    const current = currentDisplayCaseCost(level);
    const previous = await loadPreviousCaseCosts(
      [product.id],
      new Map([[product.id, current]]),
      undefined
    );
    assert.equal(previous.get(product.id) ?? null, null);
    assert.deepEqual(
      computeCaseCostChange({
        currentCaseCost: current,
        previousCaseCost: previous.get(product.id) ?? null,
      }),
      { kind: 'none' }
    );
  }
);

