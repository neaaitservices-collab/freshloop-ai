import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import {
  getOperationalStockLevels,
  lookupOperationalOnHand,
} from '@/lib/domains/stores/operationalStockLevels';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('operational stock: single store matches unscoped levels', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length !== 1) {
    t.skip('single-store pilot fixture');
    return;
  }
  const scope: OperationalStoreScope = {
    storeId: stores[0]!.id,
    defaultStoreId: stores[0]!.id,
    isDefaultStore: true,
    multiStore: false,
  };
  const [unscoped, scoped] = await Promise.all([
    getStockLevels({ bypassCache: true }),
    getOperationalStockLevels(scope, { bypassCache: true }),
  ]);
  assert.equal(scoped.length, unscoped.length);
  const byId = new Map(unscoped.map((row) => [row.productId, row.onHand]));
  for (const row of scoped) {
    assert.equal(row.onHand, byId.get(row.productId));
  }
});

test('operational stock: multi-store scopes on-hand', async (t) => {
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
    select: { id: true, name: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('missing catalog');
    return;
  }
  const tag = `ops-stock-${Date.now()}`;
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { referenceId: { startsWith: tag } } });
    await prisma.store.deleteMany({ where: { slug: { startsWith: 'ops-test-' } } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: staff.id,
        qtyChange: 3,
        transactionType: 'Adjustment',
        fromLocation: 'Retail_Floor',
        toLocation: 'Retail_Floor',
        unitCostAtTime: 1,
        referenceId: `${tag}-a`,
        storeId: storeA.id,
      },
      {
        productId: product.id,
        staffId: staff.id,
        qtyChange: 7,
        transactionType: 'Adjustment',
        fromLocation: 'Retail_Floor',
        toLocation: 'Retail_Floor',
        unitCostAtTime: 1,
        referenceId: `${tag}-b`,
        storeId: storeB.id,
      },
    ],
  });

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
  const [levelsA, levelsB, onHandB] = await Promise.all([
    getOperationalStockLevels(scopeA, { bypassCache: true }),
    getOperationalStockLevels(scopeB, { bypassCache: true }),
    lookupOperationalOnHand(scopeB, product.name),
  ]);
  const rowA = levelsA.find((r) => r.productId === product.id);
  const rowB = levelsB.find((r) => r.productId === product.id);
  assert.ok(rowA && rowA.onHand >= 3);
  assert.ok(rowB && rowB.onHand >= 7);
  assert.equal(onHandB.matched, true);
  assert.ok(onHandB.onHand >= 7);
});