import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { storeScopedStockLevels } from '@/lib/domains/stats/storeScopedStockLevels';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('storeScopedStockLevels filters on-hand by store_id', { skip: !hasDb }, async (t) => {
  const stamp = `scoped-stock-${Date.now()}`;
  const storeB = await prisma.store.create({
    data: { name: `Scope B ${stamp}`, slug: `scope-b-${stamp}`, timezone: 'America/Toronto' },
  });
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const product = await prisma.product.create({
    data: {
      name: `Scoped on-hand ${stamp}`,
      department: 'PRODUCE',
      standardCost: 5,
      retailPrice: 10,
      shelfLifeDays: 4,
      unitType: 'UNIT',
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'scope-a',
        qtyChange: 3,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 5,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        staffId: 'scope-b',
        qtyChange: 7,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 5,
        storeId: storeB.id,
      },
    ],
  });

  const levelsA = await storeScopedStockLevels({
    kind: 'store',
    storeId: defaultStoreId,
    isDefaultStore: true,
  });
  const levelsB = await storeScopedStockLevels({
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  const rowA = levelsA.find((r) => r.productId === product.id);
  const rowB = levelsB.find((r) => r.productId === product.id);
  assert.equal(rowA?.onHand, 3);
  assert.equal(rowB?.onHand, 7);
});