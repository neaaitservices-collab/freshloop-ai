import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { getStockLevel } from '@/lib/domains/inventory/stock';
import { commitInvoiceOcrReceipts } from '@/lib/domains/receiving/invoiceOcrCommit';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { roundCad } from '@/lib/utils/money';

const hasDb = canRunDbIntegrationTests();

function letterToken(): string {
  let token = '';
  while (token.length < 12) token += randomUUID().replace(/[0-9]/g, '');
  return token.slice(0, 12);
}

async function cleanupProducts(productIds: string[], supplierId: string, staffId: string): Promise<void> {
  if (productIds.length > 0) {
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
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.invoiceLineItem.deleteMany({ where: { invoice: { supplierId } } });
  await prisma.vendorInvoice.deleteMany({ where: { supplierId } });
  await prisma.supplierInvoiceDocument.deleteMany({ where: { supplierId } });
  await prisma.invoiceOcrDraft.deleteMany({ where: { staffId } });
  await prisma.supplier.deleteMany({ where: { id: supplierId } });
}

test(
  'Tony Deodato bag and weighed beet lines stay two products and keep the bag case cost',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const token = letterToken();
    const bagName = `10LB GOLDEN BEETS ${token}`;
    const weighedName = `GOLDEN BEETS ${token}`;
    const bagCode = 'BE02Q';
    const weighedCode = 'BE02QL';
    const supplier = await prisma.supplier.create({ data: { name: `Deodato ${token}` } });
    const staffId = `staff-${token}`;
    const createdIds: string[] = [];
    t.after(async () => {
      const named = await prisma.product.findMany({
        where: { name: { in: [bagName, weighedName] } },
        select: { id: true },
      });
      await cleanupProducts(
        [...new Set([...createdIds, ...named.map((row) => row.id)])],
        supplier.id,
        staffId
      );
    });

    const first = await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `907193-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 1,
          quantity_kind: 'cases',
          unit: 'BAG',
          unit_cost: 14,
          line_name: bagName,
          printed_name: bagName,
          department: 'PRODUCE',
          case_pack_size: 10,
          supplier_code: bagCode,
          line_confidence: 0.99,
        },
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 5.73,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: weighedName,
          printed_name: weighedName,
          department: 'PRODUCE',
          case_pack_size: 1,
          pack_unit: 'LB',
          supplier_code: weighedCode,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `907193-${token}`,
        invoiceDate: '2026-12-29',
        totalAmount: 25.35,
        departmentBreakdown: { PRODUCE: 25.35 },
      },
    });

    const bagReceipt = first.receipts[0];
    const weighedReceipt = first.receipts[1];
    assert.ok(bagReceipt?.productId);
    assert.ok(weighedReceipt?.productId);
    createdIds.push(bagReceipt.productId, weighedReceipt.productId);
    assert.notEqual(bagReceipt.productId, weighedReceipt.productId);

    const products = await prisma.product.findMany({
      where: { id: { in: [bagReceipt.productId, weighedReceipt.productId] } },
      select: {
        id: true,
        name: true,
        receiveCaseCost: true,
        receivePackSize: true,
        casePackSize: true,
        standardCost: true,
      },
    });
    assert.equal(products.length, 2);
    const bag = products.find((row) => row.id === bagReceipt.productId);
    const weighed = products.find((row) => row.id === weighedReceipt.productId);
    assert.ok(bag);
    assert.ok(weighed);
    assert.equal(roundCad(bag.receiveCaseCost ?? 0), 14);
    assert.equal(bag.receivePackSize, 10);
    assert.equal(bag.casePackSize, 10);
    assert.equal(roundCad(weighed.standardCost ?? 0), 1.98);
    const weighedStock = await getStockLevel(weighed.id);
    assert.equal(Number(weighedStock.onHand.toFixed(2)), 5.73);

    const learned = await prisma.supplierProductMatch.findMany({
      where: { supplierId: supplier.id, matchType: 'code', matchKey: weighedCode },
    });
    assert.equal(
      learned.some((row) => row.productId === bag.id),
      false
    );

    const bagBefore = await prisma.product.findUnique({
      where: { id: bag.id },
      select: { receiveCaseCost: true, receivePackSize: true, casePackSize: true, standardCost: true },
    });
    await prisma.supplierProductMatch.deleteMany({
      where: { supplierId: supplier.id, matchType: 'code', matchKey: weighedCode },
    });
    await prisma.supplierProductMatch.create({
      data: {
        supplierId: supplier.id,
        matchType: 'code',
        matchKey: weighedCode,
        printedValue: weighedCode,
        productId: bag.id,
        createdById: staffId,
        updatedById: staffId,
      },
    });

    const matched = await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `907194-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: bag.id,
          create_new: false,
          quantity: 5.73,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: weighedName,
          printed_name: weighedName,
          department: 'PRODUCE',
          case_pack_size: 1,
          supplier_code: weighedCode,
          match_source: 'code',
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `907194-${token}`,
        invoiceDate: '2026-12-30',
        totalAmount: 11.35,
        departmentBreakdown: { PRODUCE: 11.35 },
      },
    });
    assert.equal(matched.receipts[0]?.productId, bag.id);
    const bagAfter = await prisma.product.findUnique({
      where: { id: bag.id },
      select: { receiveCaseCost: true, receivePackSize: true, casePackSize: true, standardCost: true },
    });
    assert.equal(roundCad(bagAfter?.receiveCaseCost ?? 0), roundCad(bagBefore?.receiveCaseCost ?? 0));
    assert.equal(bagAfter?.receivePackSize, bagBefore?.receivePackSize);
    assert.equal(bagAfter?.casePackSize, bagBefore?.casePackSize);
    const bagLot = await prisma.inventoryLot.findFirst({
      where: { productId: bag.id },
      orderBy: { receivedAt: 'desc' },
      select: { unitCostAtTime: true, qtyRemaining: true },
    });
    assert.ok(bagLot);
    assert.equal(roundCad(bagLot.unitCostAtTime ?? 0), 1.98);

    const caseName = `CASE CARROTS ${token}`;
    const caseProduct = await prisma.product.create({
      data: {
        name: caseName,
        department: 'PRODUCE',
        casePackSize: 10,
        receivePackSize: 10,
        splitFactor: 1,
        standardCost: 1.4,
        receiveCaseCost: 14,
        packMeasureUnit: 'case',
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    createdIds.push(caseProduct.id);
    await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `907195-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: caseProduct.id,
          create_new: false,
          quantity: 1,
          quantity_kind: 'cases',
          unit: 'CASE',
          unit_cost: 16,
          line_name: caseName,
          department: 'PRODUCE',
          case_pack_size: 10,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `907195-${token}`,
        invoiceDate: '2026-12-31',
        totalAmount: 16,
        departmentBreakdown: { PRODUCE: 16 },
      },
    });
    const caseAfter = await prisma.product.findUnique({
      where: { id: caseProduct.id },
      select: { receiveCaseCost: true },
    });
    assert.equal(roundCad(caseAfter?.receiveCaseCost ?? 0), 16);
  }
);

test(
  'same-name bag and two weighed lines keep one weighed SKU and the bag case cost',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const token = letterToken();
    const bagName = `10LB GOLDEN BEETS ${token}`;
    const weighedName = `GOLDEN BEETS ${token}`;
    const bagCode = 'BE02Q';
    const weighedCode = 'BE02QL';
    const supplier = await prisma.supplier.create({ data: { name: `Deodato batch ${token}` } });
    const staffId = `staff-batch-${token}`;
    const createdIds: string[] = [];
    t.after(async () => {
      const named = await prisma.product.findMany({
        where: { name: { in: [bagName, weighedName] } },
        select: { id: true },
      });
      await cleanupProducts(
        [...new Set([...createdIds, ...named.map((row) => row.id)])],
        supplier.id,
        staffId
      );
    });

    const committed = await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `907196-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 1,
          quantity_kind: 'cases',
          unit: 'BAG',
          unit_cost: 16,
          line_name: bagName,
          printed_name: bagName,
          department: 'PRODUCE',
          case_pack_size: 10,
          supplier_code: bagCode,
          line_confidence: 0.99,
        },
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 5.73,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: weighedName,
          printed_name: weighedName,
          department: 'PRODUCE',
          case_pack_size: 1,
          pack_unit: 'LB',
          supplier_code: weighedCode,
          line_confidence: 0.99,
        },
        {
          product_id: '',
          create_new: true,
          remember: true,
          quantity: 2.5,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: weighedName,
          printed_name: weighedName,
          department: 'PRODUCE',
          case_pack_size: 1,
          pack_unit: 'LB',
          supplier_code: weighedCode,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `907196-${token}`,
        invoiceDate: '2026-12-29',
        totalAmount: 32.3,
        departmentBreakdown: { PRODUCE: 32.3 },
      },
    });

    const bagId = committed.receipts[0]?.productId ?? '';
    const weighedId = committed.receipts[1]?.productId ?? '';
    const secondWeighedId = committed.receipts[2]?.productId ?? '';
    assert.ok(bagId);
    assert.ok(weighedId);
    assert.equal(weighedId, secondWeighedId);
    assert.notEqual(bagId, weighedId);
    createdIds.push(bagId, weighedId);

    const named = await prisma.product.findMany({
      where: { name: { in: [bagName, weighedName] } },
      select: { id: true },
    });
    assert.equal(named.length, 2);

    const bag = await prisma.product.findUnique({
      where: { id: bagId },
      select: { receiveCaseCost: true, standardCost: true, receivePackSize: true },
    });
    assert.equal(roundCad(bag?.receiveCaseCost ?? 0), 16);
    assert.equal(roundCad(bag?.standardCost ?? 0), 1.6);
    assert.equal(bag?.receivePackSize, 10);

    const learned = await prisma.supplierProductMatch.findMany({
      where: { supplierId: supplier.id, matchType: 'code', matchKey: weighedCode },
    });
    assert.equal(
      learned.some((row) => row.productId === bagId),
      false
    );
  }
);

test(
  'a weighed line in the same batch does not undo an earlier case cost update',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const token = letterToken();
    const supplier = await prisma.supplier.create({ data: { name: `Deodato keep ${token}` } });
    const staffId = `staff-keep-${token}`;
    const bag = await prisma.product.create({
      data: {
        name: `CASE BEETS ${token}`,
        department: 'PRODUCE',
        casePackSize: 10,
        receivePackSize: 10,
        splitFactor: 1,
        standardCost: 1.4,
        receiveCaseCost: 14,
        packMeasureUnit: 'each',
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProducts([bag.id], supplier.id, staffId);
    });

    await commitInvoiceOcrReceipts({
      staffId,
      referenceId: `907197-${token}`,
      actorIsManager: true,
      manualReviewOverride: true,
      confirmedItems: [
        {
          product_id: bag.id,
          create_new: false,
          quantity: 1,
          quantity_kind: 'cases',
          unit: 'CASE',
          unit_cost: 16,
          line_name: bag.name,
          department: 'PRODUCE',
          case_pack_size: 10,
          line_confidence: 0.99,
        },
        {
          product_id: bag.id,
          create_new: false,
          quantity: 5.73,
          quantity_kind: 'units',
          unit: 'LBS',
          unit_cost: 1.98,
          line_name: bag.name,
          department: 'PRODUCE',
          case_pack_size: 1,
          line_confidence: 0.99,
        },
      ],
      invoiceMeta: {
        vendorName: supplier.name,
        supplierId: supplier.id,
        invoiceNumber: `907197-${token}`,
        invoiceDate: '2026-12-30',
        totalAmount: 27.35,
        departmentBreakdown: { PRODUCE: 27.35 },
      },
    });
    const after = await prisma.product.findUnique({
      where: { id: bag.id },
      select: { receiveCaseCost: true, standardCost: true },
    });
    assert.equal(roundCad(after?.receiveCaseCost ?? 0), 16);
    assert.equal(roundCad(after?.standardCost ?? 0), 1.6);
  }
);
