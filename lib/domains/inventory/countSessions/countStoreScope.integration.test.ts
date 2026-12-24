import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { batchSumOnHandAllCountLocations } from '@/lib/domains/inventory/countSessions/batchStockAtTimestamp';
import { getStoreScopedMovingAverageCost } from '@/lib/domains/inventory/countSessions/countStoreCost';
import { sumOnHandAllCountLocations } from '@/lib/domains/inventory/countSessions/countAllLocations';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('count snapshots use per-store on-hand and MAC in multi-store mode', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const product = await prisma.product.findFirst({
    where: { catalogActive: true, isManufactured: false },
    select: { id: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('missing catalog');
    return;
  }

  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const tag = `count-scope-${Date.now()}`;
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { referenceId: { startsWith: tag } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: staff.id,
        qtyChange: 14,
        transactionType: 'Receive',
        fromLocation: 'Main_Storage',
        toLocation: 'Retail_Floor',
        unitCostAtTime: 10,
        referenceId: `${tag}-recv-a`,
        storeId: storeA.id,
      },
      {
        productId: product.id,
        staffId: staff.id,
        qtyChange: 5,
        transactionType: 'Receive',
        fromLocation: 'Main_Storage',
        toLocation: 'Retail_Floor',
        unitCostAtTime: 15,
        referenceId: `${tag}-recv-b`,
        storeId: storeB.id,
      },
      {
        productId: product.id,
        staffId: staff.id,
        qtyChange: -1,
        transactionType: 'Waste',
        fromLocation: 'Retail_Floor',
        toLocation: 'Waste_Bin',
        unitCostAtTime: 15,
        referenceId: `${tag}-waste-b`,
        storeId: storeB.id,
      },
    ],
  });
  const at = new Date();

  const scopeA: OperationalStoreScope = {
    storeId: storeA.id,
    defaultStoreId: storeA.id,
    isDefaultStore: true,
    multiStore: true,
  };
  const scopeB: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: storeA.id,
    isDefaultStore: false,
    multiStore: true,
  };

  const [totalA, totalB, macB, batchB] = await Promise.all([
    sumOnHandAllCountLocations(product.id, at, prisma, scopeA),
    sumOnHandAllCountLocations(product.id, at, prisma, scopeB),
    getStoreScopedMovingAverageCost(product.id, scopeB, prisma),
    batchSumOnHandAllCountLocations([{ productId: product.id, at }], prisma, scopeB),
  ]);

  const unscoped = await sumOnHandAllCountLocations(product.id, at, prisma);
  assert.equal(totalB, 4);
  assert.equal(macB, 15);
  assert.equal(batchB.get(product.id), 4);
  assert.ok(totalA > totalB);
  assert.ok(unscoped >= totalA);
});