import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { createBundle } from '@/lib/domains/bundles/bundleRecipes';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import { getBuyListLevelsWithForecast } from '@/lib/domains/inventory/buyListLevels';
import { getStoreStats } from '@/lib/domains/stats/storeStats';
import { createCountSession } from '@/lib/domains/inventory/countSessions/countSessions';
import { listCountSessionProducts } from '@/lib/domains/inventory/countSessions/countSessionProducts';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
} from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('FreshLoop bundles stay out of inventory totals, valuation, count sheets, and buy list', { skip: !hasDb }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;
  await ensureCountSessionsFixtureStore();

  const stamp = `bundle-catalog-${Date.now()}`;
  const lettuce = await prisma.product.create({
    data: {
      name: `Romaine lettuce ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1.1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const tomato = await prisma.product.create({
    data: {
      name: `Roma tomatoes ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 0.45,
      retailPrice: 1,
      catalogActive: true,
    },
  });
  const cucumber = await prisma.product.create({
    data: {
      name: `English cucumber ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 0.4,
      retailPrice: 1.5,
      catalogActive: true,
    },
  });

  const session = await createCountSession({
    actorId: `bundle-catalog-${stamp}`,
    scopeDepartment: 'PRODUCE',
  });

  t.after(async () => {
    const bundles = await prisma.bundle.findMany({
      where: { name: { contains: stamp } },
      select: { id: true },
    });
    const ids = bundles.map((bundle) => bundle.id);
    await prisma.countLine.deleteMany({ where: { sessionId: session.id } });
    await prisma.countSession.deleteMany({ where: { id: session.id } });
    if (ids.length > 0) {
      await prisma.bundleItem.deleteMany({ where: { bundleId: { in: ids } } });
      await prisma.bundle.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.product.deleteMany({
      where: { id: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
  });

  const beforeLevels = await getStockLevels({ bypassCache: true });
  const beforeStats = await getStoreStats(null, { bypassCache: true });
  const beforeBuy = await getBuyListLevelsWithForecast(undefined, { bypassCache: true });
  const beforeCount = await listCountSessionProducts(session.id);

  const created = await createBundle({
    name: `Salad kit ${stamp}`,
    bundleSku: `SALAD-${stamp}`,
    bundlePrice: 6.99,
    components: [
      { productId: lettuce.id, quantity: 1 },
      { productId: tomato.id, quantity: 2 },
      { productId: cucumber.id, quantity: 1 },
    ],
  });
  assert.equal(created.bundlePrice, 6.99);

  const afterLevels = await getStockLevels({ bypassCache: true });
  const afterStats = await getStoreStats(null, { bypassCache: true });
  const afterBuy = await getBuyListLevelsWithForecast(undefined, { bypassCache: true });
  const afterCount = await listCountSessionProducts(session.id);

  assert.equal(afterLevels.length, beforeLevels.length);
  assert.deepEqual(
    afterLevels.map((row) => row.productId).sort(),
    beforeLevels.map((row) => row.productId).sort()
  );
  assert.equal(
    afterLevels.some((row) => row.productId === created.id || row.name === created.name),
    false
  );
  assert.equal(afterStats.inventoryValue, beforeStats.inventoryValue);
  assert.equal(afterBuy.length, beforeBuy.length);
  assert.deepEqual(
    afterBuy.map((row) => row.productId).sort(),
    beforeBuy.map((row) => row.productId).sort()
  );
  assert.equal(
    afterBuy.some((row) => row.productId === created.id || row.name === created.name),
    false
  );
  assert.deepEqual(
    afterCount.map((row) => row.id).sort(),
    beforeCount.map((row) => row.id).sort()
  );
  assert.equal(
    afterCount.some((row) => row.id === created.id || row.name === created.name),
    false
  );
});
