import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getStockLevel } from '@/lib/domains/inventory/stock';
import { catalogStockTotals } from '@/lib/domains/inventory/catalogStockTotals';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

test('storageQty and catalog total include prep, deli, and storage without changing floor fields', {
  skip: !hasCiDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `catalog-total-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Total stock ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 2,
      retailPrice: 5,
      casePackSize: 12,
      parCases: 2,
      catalogActive: true,
    },
  });

  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId,
        qtyChange: 24,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        referenceId: `RCV-FLOOR-${stamp}`,
      },
      {
        productId: product.id,
        staffId,
        qtyChange: 6,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 2,
        referenceId: `RCV-PREP-${stamp}`,
      },
      {
        productId: product.id,
        staffId,
        qtyChange: 4,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 2,
        referenceId: `RCV-DELI-${stamp}`,
      },
      {
        productId: product.id,
        staffId,
        qtyChange: 8,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Main_Storage,
        unitCostAtTime: 2,
        referenceId: `RCV-STOR-${stamp}`,
      },
    ],
  });

  const level = await getStockLevel(product.id);
  assert.ok(level);
  assert.equal(level.onHand, 24);
  assert.equal(level.kitchenPrepQty, 6);
  assert.equal(level.productionQty, 4);
  assert.equal(level.storageQty, 8);
  const totals = catalogStockTotals(level);
  assert.equal(totals.total, 42);
  assert.equal(level.onHandCases, 2);
  assert.equal(level.low, false);
  assert.ok(level.orderCases >= 0);
});