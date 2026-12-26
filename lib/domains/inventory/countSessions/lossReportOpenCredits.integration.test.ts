import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  loadUnexplainedLossReport,
  lossReportRange,
} from '@/lib/domains/inventory/countSessions/lossReport';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const ciOnly = !canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function ensureDefaultStore(): Promise<{ id: string }> {
  const existing = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (existing) return existing;
  return prisma.store.create({
    data: { slug: `lr-default-${randomUUID().slice(0, 8)}`, name: 'Loss report default' },
    select: { id: true },
  });
}

test('loss report open credits follow the operational store in multi-store mode', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `lr-b-${randomUUID().slice(0, 8)}`, name: 'Loss report B' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Loss credit supplier ${Date.now()}` },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const range = lossReportRange('30d');
  const storeBScope: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: defaultStore.id,
    isDefaultStore: false,
    multiStore: true,
  };
  const beforeB = await loadUnexplainedLossReport(range, storeBScope);

  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 5,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      storeId: defaultStore.id,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 9,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      storeId: storeB.id,
    },
  });

  const storeBReport = await loadUnexplainedLossReport(range, storeBScope);
  assert.equal(storeBReport.pendingVendorCredits.count, beforeB.pendingVendorCredits.count + 1);
  assert.equal(
    Number((storeBReport.pendingVendorCredits.total - beforeB.pendingVendorCredits.total).toFixed(2)),
    9
  );
});

test('loss report open credits stay combined when operational scope is single-store', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `lr-all-${randomUUID().slice(0, 8)}`, name: 'Loss report all' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Loss all supplier ${Date.now()}` },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const range = lossReportRange('30d');
  const singleStoreScope: OperationalStoreScope = {
    storeId: defaultStore.id,
    defaultStoreId: defaultStore.id,
    isDefaultStore: true,
    multiStore: false,
  };
  const beforeCombined = await loadUnexplainedLossReport(range);
  const beforeSingle = await loadUnexplainedLossReport(range, singleStoreScope);

  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 3,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      storeId: defaultStore.id,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 6,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      storeId: storeB.id,
    },
  });

  const combined = await loadUnexplainedLossReport(range);
  const single = await loadUnexplainedLossReport(range, singleStoreScope);
  assert.equal(combined.pendingVendorCredits.count, beforeCombined.pendingVendorCredits.count + 2);
  assert.equal(
    Number((combined.pendingVendorCredits.total - beforeCombined.pendingVendorCredits.total).toFixed(2)),
    9
  );
  assert.equal(single.pendingVendorCredits.count, beforeSingle.pendingVendorCredits.count + 2);
  assert.equal(
    Number((single.pendingVendorCredits.total - beforeSingle.pendingVendorCredits.total).toFixed(2)),
    9
  );
});
