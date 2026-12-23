import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { listReceivingDeliveryLogs } from '@/lib/domains/receiving/receivingDeliveries';
import { listFloorBundlePromos } from '@/lib/domains/pricing/floorBundlePromo';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('receiving logs respect operational store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const scope: OperationalStoreScope = {
    storeId: stores[1]!.id,
    defaultStoreId: stores[0]!.id,
    isDefaultStore: false,
    multiStore: true,
  };
  const scoped = await listReceivingDeliveryLogs(undefined, scope);
  const unscoped = await listReceivingDeliveryLogs();
  assert.ok(scoped.logs.length <= unscoped.logs.length);
});

test('bundle promos list is store-scoped', async (t) => {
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
    where: { catalogActive: true },
    select: { id: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('missing product');
    return;
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const tag = `promo-${Date.now()}`;
  t.after(async () => {
    await prisma.floorBundlePromo.deleteMany({
      where: { productId: product.id, label: { contains: tag } },
    });
  });

  await prisma.floorBundlePromo.create({
    data: {
      productId: product.id,
      minUnits: 2,
      bundlePrice: 5,
      label: `${tag}-a`,
      createdById: staff.id,
      isActive: true,
      storeId: storeA.id,
    },
  });

  await prisma.floorBundlePromo.create({
    data: {
      productId: product.id,
      minUnits: 2,
      bundlePrice: 6,
      label: `${tag}-b-old`,
      createdById: staff.id,
      isActive: true,
      storeId: storeB.id,
    },
  });

  const scopeB: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: storeA.id,
    isDefaultStore: false,
    multiStore: true,
  };

  const listA = await listFloorBundlePromos(true, {
    storeId: storeA.id,
    defaultStoreId: storeA.id,
    isDefaultStore: true,
    multiStore: true,
  });
  const listB = await listFloorBundlePromos(true, scopeB);
  assert.ok(listA.some((p) => p.label?.includes(`${tag}-a`)));
  assert.ok(!listA.some((p) => p.label?.includes(`${tag}-b-old`)));
  assert.ok(listB.some((p) => p.label?.includes(`${tag}-b-old`)));
  assert.ok(!listB.some((p) => p.label?.includes(`${tag}-a`)));
});