import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma, readShelfOnHandPair } from '@/lib/domains/inventory/ledger';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import {
  getStockLevel,
  postProductReceipt,
  setStockCases,
  shopperShelfCases,
  shopperShelfUnits,
} from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function receiveLine(
  productId: string,
  overrides: Partial<ReceivingLogPostInput> = {}
): ReceivingLogPostInput {
  return {
    itemName: 'ENGLISH CUCUMBER LARGE',
    productId,
    casesReceived: 2,
    caseCost: 24,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
    marginMode: '40',
    currentRetailPrice: 0,
    department: 'PRODUCE',
    externalLogId: crypto.randomUUID(),
    ...overrides,
  };
}

test('count then receive leaves three cases on the shopper shelf', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `count-recv-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Cucumber ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      receivePackSize: 12,
      splitFactor: 1,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.receivingDelivery.deleteMany({ where: { catalogProductId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await setStockCases(product.id, 1, `mgr-${stamp}`, 'Manager');
  await prisma.$transaction((tx) =>
    postInvoiceReceiptBatch(tx, [receiveLine(product.id)], {
      staffId: `staff-${stamp}`,
      supplierName: 'Dock',
    })
  );

  const level = await getStockLevel(product.id);
  assert.equal(shopperShelfUnits(level), 36);
  assert.equal(shopperShelfCases(level), 3);
});

test('receiving two cases at twelve per case posts twenty-four units and two cases', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `recv-cases-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Receive SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      receivePackSize: 12,
      splitFactor: 1,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.receivingDelivery.deleteMany({ where: { catalogProductId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await prisma.$transaction((tx) =>
    postInvoiceReceiptBatch(tx, [receiveLine(product.id)], {
      staffId: `staff-${stamp}`,
      supplierName: 'Dock',
    })
  );

  const receive = await prisma.inventoryTransaction.findFirst({
    where: { productId: product.id, transactionType: TransactionType.Receive },
    orderBy: { timestamp: 'desc' },
  });
  assert.ok(receive);
  assert.equal(Number(receive.qtyChange), 24);
  assert.equal(Number(receive.qtyCases), 2);
});

test('physical override shrink writes matching unit and case quantities', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `override-shrink-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Shrink SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      receivePackSize: 12,
      splitFactor: 1,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await postProductReceipt({
    productId: product.id,
    quantityUnits: 48,
    unitCostAtTime: 2,
    staffId: `staff-${stamp}`,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `rcv-${stamp}`,
  });

  await setStockCases(product.id, 1, `mgr-${stamp}`, 'Manager');

  const shrink = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: product.id,
      notes: { contains: 'Admin stock override: shrink' },
    },
    orderBy: { timestamp: 'desc' },
  });
  assert.ok(shrink);
  assert.equal(Number(shrink.qtyChange), -36);
  assert.equal(Number(shrink.qtyCases), -3);
});

test('zero case count is accepted and clears shopper shelf units', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `override-zero-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Zero SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await postProductReceipt({
    productId: product.id,
    quantityUnits: 12,
    unitCostAtTime: 2,
    staffId: `staff-${stamp}`,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `rcv-${stamp}`,
  });

  await setStockCases(product.id, 0, `mgr-${stamp}`, 'Manager');
  const shelf = await readShelfOnHandPair(product.id);
  assert.equal(Number((shelf.floor + shelf.deli).toFixed(2)), 0);
});

test('setStockCases rejects negative counts without writing ledger rows', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `override-reject-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Reject SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  const before = await prisma.inventoryTransaction.count({ where: { productId: product.id } });
  await assert.rejects(() => setStockCases(product.id, -7.25, `mgr-${stamp}`, 'Manager'), /zero or greater/);
  const after = await prisma.inventoryTransaction.count({ where: { productId: product.id } });
  assert.equal(after, before);
});

test('on-hand snapshot ignores a mismatched qty_cases seed row', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `drift-display-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Display SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: `staff-${stamp}`,
      qtyChange: 24,
      qtyCases: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: `good-${stamp}`,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: `staff-${stamp}`,
      qtyChange: 2,
      qtyCases: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: `bad-${stamp}`,
      notes: 'seeded mismatched qty_cases',
    },
  });

  const level = await getStockLevel(product.id);
  assert.equal(level.onHand, 26);
  assert.equal(shopperShelfCases(level), Number((26 / 12).toFixed(4)));
});