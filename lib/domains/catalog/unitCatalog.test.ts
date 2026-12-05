import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { catalogUnitUsage, deleteCatalogUnit, findCatalogUnitByAbbrev } from '@/lib/domains/catalog/unitCatalog';
import { assertReceivingLogUnits } from '@/lib/domains/receiving/receivingLogPost';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('deleteCatalogUnit refuses when unit is on a product', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const lb = await findCatalogUnitByAbbrev('lb');
  assert.ok(lb);
  const product = await prisma.product.create({
    data: {
      name: `ZzzUnitDelete_${Date.now()}`,
      department: 'PRODUCE',
      packUnitId: lb.id,
    },
    select: { id: true },
  });
  t.after(async () => {
    await prisma.product.deleteMany({ where: { id: product.id } });
  });
  await assert.rejects(() => deleteCatalogUnit(lb.id), /Archive it instead/);
  const usage = await catalogUnitUsage(lb.id);
  assert.ok(usage.products >= 1);
});

test('assertReceivingLogUnits accepts aligned pack and yield units', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  await assertReceivingLogUnits({
    itemName: 'ZzzUnitCommit',
    casesReceived: 1,
    caseCost: 10,
    packSize: 10,
    splitFactor: 1,
    retailUnit: 'lb',
    packUnitAbbrev: 'lb',
    yieldUnitAbbrev: 'lb',
    yieldMultiplier: 1,
    originalQuantity: 1,
    originalUnitAbbrev: 'bag',
    marginMode: '40',
    currentRetailPrice: 2,
    externalLogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99',
  });
});