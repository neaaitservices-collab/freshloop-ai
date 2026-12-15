import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma, readShelfOnHandPair } from '@/lib/domains/inventory/ledger';
import {
  getStockLevel,
  postProductReceipt,
  setStockCases,
  shopperShelfCases,
  shopperShelfUnits,
} from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('setStockCases sets shopper shelf total and recovers negative floor drift', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `set-cases-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Count SKU ${stamp}`,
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
    quantityUnits: 24,
    unitCostAtTime: 2,
    staffId: `staff-${stamp}`,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `rcv-${stamp}`,
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: `staff-${stamp}`,
      qtyChange: -46.8,
      qtyCases: -3.9,
      transactionType: TransactionType.Adjustment,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Waste_Bin,
      unitCostAtTime: 2,
      referenceId: `drift-${stamp}`,
      notes: 'test drift',
    },
  });

  const shelfBefore = await readShelfOnHandPair(product.id);
  assert.ok(shelfBefore.floor < -20);

  const { level } = await setStockCases(product.id, 1, `mgr-${stamp}`, 'Manager');
  assert.equal(shopperShelfUnits(level), 12);
  assert.equal(shopperShelfCases(level), 1);

  const shelfAfter = await readShelfOnHandPair(product.id);
  assert.equal(Number((shelfAfter.floor + shelfAfter.deli).toFixed(2)), 12);

  const reload = await getStockLevel(product.id);
  assert.equal(shopperShelfCases(reload), 1);
});

test('setStockCases is a no-op when shopper shelf already matches', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `set-cases-noop-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Noop SKU ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 10,
      standardCost: 1,
      retailPrice: 2,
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
    quantityUnits: 10,
    unitCostAtTime: 1,
    staffId: `staff-${stamp}`,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `rcv-${stamp}`,
  });

  const before = await prisma.inventoryTransaction.count({ where: { productId: product.id } });
  await setStockCases(product.id, 1, `mgr-${stamp}`, 'Manager');
  const after = await prisma.inventoryTransaction.count({ where: { productId: product.id } });
  assert.equal(after, before);
});