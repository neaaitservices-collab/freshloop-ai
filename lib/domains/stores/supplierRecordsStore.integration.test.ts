import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  Department,
  SupplierActivitySource,
  SupplierActivityType,
  UnitType,
} from '@prisma/client';
import { NextRequest } from 'next/server';
import { POST as postReceivingDisposition } from '@/app/api/receiving-dispositions/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { prisma } from '@/lib/db/prisma';
import { mergeCatalogProducts } from '@/lib/domains/catalog/mergeProducts';
import { loadOpenVendorCreditsSummary } from '@/lib/domains/inventory/countSessions/openCreditsTotal';
import {
  createReceivingDisposition,
  listHiddenReceivingLogIds,
  listPendingVendorCredits,
  ReceivingDispositionNotFoundError,
  resolveVendorCredit,
} from '@/lib/domains/receiving/receivingDisposition';
import { getStoreStats, invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { supplierActivityDb } from '@/lib/domains/suppliers/supplierActivityStore';
import { getVendorAnalyticsBundle } from '@/lib/domains/suppliers/vendorAnalytics';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const ciOnly = !canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function scopeFor(
  storeId: string,
  defaultStoreId: string,
  multiStore: boolean
): OperationalStoreScope {
  return {
    storeId,
    defaultStoreId,
    isDefaultStore: storeId === defaultStoreId,
    multiStore,
  };
}

function setScopeAuth(user: { id: string; role: 'ADMIN' } | null) {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<{
        id: string;
        name: string;
        email: string;
        role: 'ADMIN';
        position: string;
        hourlyRate: null;
      } | null>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = user
    ? async () => ({
        id: user.id,
        name: 'Admin',
        email: `${user.id}@supplier-store.test`,
        role: 'ADMIN',
        position: 'Owner',
        hourlyRate: null,
      })
    : null;
}

function setScopeCookie(storeId: string | null) {
  (globalThis as { __freshloopActiveStoreCookieTest?: string | null }).__freshloopActiveStoreCookieTest =
    storeId;
}

function clearScopeTestHooks() {
  (
    globalThis as {
      __freshloopOperationalScopeTestAuth?: (() => Promise<unknown>) | null;
    }
  ).__freshloopOperationalScopeTestAuth = null;
  delete (globalThis as { __freshloopActiveStoreCookieTest?: string | null })
    .__freshloopActiveStoreCookieTest;
}

async function ensureDefaultStore(): Promise<{ id: string }> {
  const existing = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (existing) return existing;
  return prisma.store.create({
    data: { slug: `sr-default-${randomUUID().slice(0, 8)}`, name: 'Supplier default' },
    select: { id: true },
  });
}

test('supplier records migration: columns, FK, index, trigger, and default stamp', { skip: ciOnly }, async (t) => {
  const tables = [
    'receiving_dispositions',
    'supplier_activities',
    'price_variance_logs',
    'supplier_quality_events',
  ] as const;
  for (const table of tables) {
    const cols = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND column_name = 'store_id'`,
      table
    );
    assert.equal(cols.length, 1, `${table} missing store_id`);
    const fk = await prisma.$queryRawUnsafe<{ conname: string }[]>(
      `SELECT conname FROM pg_constraint WHERE conname = $1`,
      `${table}_store_id_fkey`
    );
    assert.equal(fk.length, 1, `${table} missing store_id FK`);
    const idx = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      `SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexname = $2`,
      table,
      `${table}_store_id_idx`
    );
    assert.equal(idx.length, 1, `${table} missing store_id index`);
  }

  const defaultStore = await ensureDefaultStore();
  const supplier = await prisma.supplier.create({
    data: { name: `Stamp supplier ${Date.now()}` },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.priceVarianceLog.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierQualityEvent.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.receivingDisposition.deleteMany({
      where: { externalLogId: { startsWith: 'stamp-' } },
    });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
  });

  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `stamp-${randomUUID()}`,
      itemName: 'Stamp item',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
    },
    select: { storeId: true },
  });
  const activity = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'NOTE',
      source: 'MANUAL',
      note: 'stamp',
    },
    select: { storeId: true },
  });
  const variance = await prisma.priceVarianceLog.create({
    data: {
      supplierId: supplier.id,
      itemName: 'Stamp item',
      scannedUnitCost: 3,
      benchmarkCost: 2,
      variancePct: 50,
      thresholdPct: 8,
      source: 'OCR_SCAN',
    },
    select: { storeId: true },
  });
  const quality = await prisma.supplierQualityEvent.create({
    data: {
      supplierId: supplier.id,
      eventType: 'OCR_UNMATCHED_LINE',
      itemName: 'Stamp item',
    },
    select: { storeId: true },
  });
  assert.equal(disposition.storeId, defaultStore.id);
  assert.equal(activity.storeId, defaultStore.id);
  assert.equal(variance.storeId, defaultStore.id);
  assert.equal(quality.storeId, defaultStore.id);
});

test('migration backfill copies invoice store and leaves counts unchanged', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-b-${randomUUID().slice(0, 8)}`, name: 'Supplier store B' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Backfill supplier ${Date.now()}` },
  });
  const invoiceB = await prisma.vendorInvoice.create({
    data: {
      vendorName: 'Backfill vendor',
      supplierId: supplier.id,
      invoiceDate: new Date(),
      totalAmount: 10,
      departmentBreakdown: {},
      storeId: storeB.id,
    },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.priceVarianceLog.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierQualityEvent.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.vendorInvoice.delete({ where: { id: invoiceB.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const before = {
    activities: await prisma.supplierActivity.count(),
    variances: await prisma.priceVarianceLog.count(),
    quality: await prisma.supplierQualityEvent.count(),
    dispositions: await prisma.receivingDisposition.count(),
  };

  const activity = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      vendorInvoiceId: invoiceB.id,
      storeId: storeB.id,
    },
  });
  const variance = await prisma.priceVarianceLog.create({
    data: {
      supplierId: supplier.id,
      vendorInvoiceId: invoiceB.id,
      itemName: 'Backfill item',
      scannedUnitCost: 4,
      benchmarkCost: 2,
      variancePct: 100,
      thresholdPct: 8,
      source: 'OCR_SCAN',
      storeId: storeB.id,
    },
  });
  const quality = await prisma.supplierQualityEvent.create({
    data: {
      supplierId: supplier.id,
      eventType: 'OCR_UNMATCHED_LINE',
      vendorInvoiceId: invoiceB.id,
      itemName: 'Backfill item',
      storeId: storeB.id,
    },
  });
  const unlinked = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'NOTE',
      source: 'MANUAL',
      note: 'unlinked',
      storeId: defaultStore.id,
    },
  });

  await prisma.$executeRaw`UPDATE supplier_activities SET store_id = NULL WHERE id = ${activity.id}`;
  await prisma.$executeRaw`UPDATE price_variance_logs SET store_id = NULL WHERE id = ${variance.id}`;
  await prisma.$executeRaw`UPDATE supplier_quality_events SET store_id = NULL WHERE id = ${quality.id}`;
  await prisma.$executeRaw`UPDATE supplier_activities SET store_id = NULL WHERE id = ${unlinked.id}`;

  await prisma.$executeRaw`
    UPDATE "supplier_activities" AS a
    SET "store_id" = v."store_id"
    FROM "vendor_invoices" AS v
    WHERE a."store_id" IS NULL
      AND a."vendor_invoice_id" = v."id"
      AND v."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "price_variance_logs" AS p
    SET "store_id" = v."store_id"
    FROM "vendor_invoices" AS v
    WHERE p."store_id" IS NULL
      AND p."vendor_invoice_id" = v."id"
      AND v."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "supplier_quality_events" AS e
    SET "store_id" = v."store_id"
    FROM "vendor_invoices" AS v
    WHERE e."store_id" IS NULL
      AND e."vendor_invoice_id" = v."id"
      AND v."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "supplier_activities"
    SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
    WHERE "store_id" IS NULL
  `;

  const activityAfter = await prisma.supplierActivity.findUnique({ where: { id: activity.id } });
  const varianceAfter = await prisma.priceVarianceLog.findUnique({ where: { id: variance.id } });
  const qualityAfter = await prisma.supplierQualityEvent.findUnique({ where: { id: quality.id } });
  const unlinkedAfter = await prisma.supplierActivity.findUnique({ where: { id: unlinked.id } });
  assert.equal(activityAfter?.storeId, storeB.id);
  assert.equal(varianceAfter?.storeId, storeB.id);
  assert.equal(qualityAfter?.storeId, storeB.id);
  assert.equal(unlinkedAfter?.storeId, defaultStore.id);

  const after = {
    activities: await prisma.supplierActivity.count(),
    variances: await prisma.priceVarianceLog.count(),
    quality: await prisma.supplierQualityEvent.count(),
    dispositions: await prisma.receivingDisposition.count(),
  };
  assert.equal(after.activities, before.activities + 2);
  assert.equal(after.variances, before.variances + 1);
  assert.equal(after.quality, before.quality + 1);
  assert.equal(after.dispositions, before.dispositions);
});

test('migration backfill copies Store #2 from a receiving delivery onto a linked quality event', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-qe-${randomUUID().slice(0, 8)}`, name: 'Quality store B' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Quality backfill supplier ${Date.now()}` },
  });
  const deliveryId = randomUUID();
  t.after(async () => {
    await prisma.supplierQualityEvent.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.receivingDisposition.deleteMany({ where: { externalLogId: deliveryId } });
    await prisma.receivingDelivery.deleteMany({ where: { id: deliveryId } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.receivingDelivery.create({
    data: {
      id: deliveryId,
      payloadHash: `qe-${deliveryId}`,
      itemName: 'Store B delivery',
      casesReceived: 1,
      caseCost: 4,
      packSize: 1,
      splitFactor: 1,
      unitsAdded: 1,
      productName: 'Store B delivery',
      storeId: storeB.id,
    },
  });
  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: deliveryId,
      itemName: 'Store B delivery',
      casesReceived: 1,
      caseCost: 4,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
      supplierId: supplier.id,
    },
  });
  const quality = await prisma.supplierQualityEvent.create({
    data: {
      supplierId: supplier.id,
      eventType: 'NOT_RECEIVED',
      receivingDispositionId: disposition.id,
      itemName: 'Store B delivery',
    },
  });

  await prisma.$executeRaw`UPDATE receiving_dispositions SET store_id = NULL WHERE id = ${disposition.id}`;
  await prisma.$executeRaw`UPDATE supplier_quality_events SET store_id = NULL WHERE id = ${quality.id}`;

  await prisma.$executeRaw`
    UPDATE "receiving_dispositions" AS d
    SET "store_id" = r."store_id"
    FROM "receiving_deliveries" AS r
    WHERE d."store_id" IS NULL
      AND d."externalLogId" = r."id"
      AND r."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "receiving_dispositions" AS d
    SET "store_id" = t."store_id"
    FROM "Inventory_Transactions" AS t
    WHERE d."store_id" IS NULL
      AND d."externalLogId" = t."id"
      AND t."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "supplier_quality_events" AS e
    SET "store_id" = d."store_id"
    FROM "receiving_dispositions" AS d
    WHERE e."store_id" IS NULL
      AND e."receiving_disposition_id" = d."id"
      AND d."store_id" IS NOT NULL
  `;
  await prisma.$executeRaw`
    UPDATE "receiving_dispositions"
    SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
    WHERE "store_id" IS NULL
  `;
  await prisma.$executeRaw`
    UPDATE "supplier_quality_events"
    SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
    WHERE "store_id" IS NULL
  `;

  const dispositionAfter = await prisma.receivingDisposition.findUnique({
    where: { id: disposition.id },
  });
  const qualityAfter = await prisma.supplierQualityEvent.findUnique({
    where: { id: quality.id },
  });
  assert.equal(dispositionAfter?.storeId, storeB.id);
  assert.equal(qualityAfter?.storeId, storeB.id);
  assert.notEqual(qualityAfter?.storeId, defaultStore.id);
});

test('two stores isolate pending credits, hidden ids, timeline, open credits, analytics, and mutations', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-iso-${randomUUID().slice(0, 8)}`, name: 'Isolate B' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Isolate supplier ${Date.now()}` },
  });
  const admin = await prisma.user.create({
    data: {
      name: 'Supplier store admin',
      email: `sr-admin-${randomUUID().slice(0, 8)}@freshloop.test`,
      position: 'Owner',
      role: 'ADMIN',
      passwordHash: 'test',
    },
  });
  const tag = `iso-${Date.now()}`;
  t.after(async () => {
    clearScopeTestHooks();
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.priceVarianceLog.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierQualityEvent.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.receivingDisposition.deleteMany({
      where: { externalLogId: { startsWith: tag } },
    });
    await prisma.user.delete({ where: { id: admin.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const pendingA = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `${tag}-a`,
      itemName: 'Store A credit',
      casesReceived: 1,
      caseCost: 5,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
      supplierId: supplier.id,
      storeId: defaultStore.id,
    },
  });
  const pendingB = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `${tag}-b`,
      itemName: 'Store B credit',
      casesReceived: 2,
      caseCost: 5,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
      supplierId: supplier.id,
      storeId: storeB.id,
    },
  });
  const legacy = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `${tag}-legacy`,
      itemName: 'Legacy credit',
      casesReceived: 1,
      caseCost: 3,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
      supplierId: supplier.id,
    },
  });
  await prisma.$executeRaw`UPDATE receiving_dispositions SET store_id = NULL WHERE id = ${legacy.id}`;

  const creditA = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 5,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      note: `Auto credit for disposition ${pendingA.id}`,
      storeId: defaultStore.id,
    },
  });
  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 10,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      note: `Auto credit for disposition ${pendingB.id}`,
      storeId: storeB.id,
    },
  });
  await prisma.priceVarianceLog.create({
    data: {
      supplierId: supplier.id,
      itemName: 'A variance',
      scannedUnitCost: 4,
      benchmarkCost: 2,
      variancePct: 100,
      thresholdPct: 8,
      source: 'OCR_SCAN',
      storeId: defaultStore.id,
    },
  });
  await prisma.priceVarianceLog.create({
    data: {
      supplierId: supplier.id,
      itemName: 'B variance',
      scannedUnitCost: 6,
      benchmarkCost: 2,
      variancePct: 200,
      thresholdPct: 8,
      source: 'OCR_SCAN',
      storeId: storeB.id,
    },
  });
  await prisma.supplierQualityEvent.create({
    data: {
      supplierId: supplier.id,
      eventType: 'OCR_UNMATCHED_LINE',
      itemName: 'A quality',
      storeId: defaultStore.id,
    },
  });
  await prisma.supplierQualityEvent.create({
    data: {
      supplierId: supplier.id,
      eventType: 'OCR_UNMATCHED_LINE',
      itemName: 'B quality',
      storeId: storeB.id,
    },
  });

  const scopeA = scopeFor(defaultStore.id, defaultStore.id, true);
  const scopeB = scopeFor(storeB.id, defaultStore.id, true);
  const scopeSingle = scopeFor(defaultStore.id, defaultStore.id, false);

  const pendingStoreB = await listPendingVendorCredits(scopeB);
  assert.equal(pendingStoreB.some((row) => row.id === pendingA.id), false);
  assert.equal(pendingStoreB.some((row) => row.id === pendingB.id), true);
  assert.equal(pendingStoreB.some((row) => row.id === legacy.id), false);

  const pendingStoreA = await listPendingVendorCredits(scopeA);
  assert.equal(pendingStoreA.some((row) => row.id === pendingA.id), true);
  assert.equal(pendingStoreA.some((row) => row.id === pendingB.id), false);
  assert.equal(pendingStoreA.some((row) => row.id === legacy.id), true);

  const hiddenB = await listHiddenReceivingLogIds(scopeB);
  assert.equal(hiddenB.includes(`${tag}-a`), false);
  assert.equal(hiddenB.includes(`${tag}-b`), true);
  assert.equal(hiddenB.includes(`${tag}-legacy`), false);

  const hiddenSingle = await listHiddenReceivingLogIds(scopeSingle);
  assert.equal(hiddenSingle.includes(`${tag}-a`), true);
  assert.equal(hiddenSingle.includes(`${tag}-b`), true);

  const resolvedFromB = await resolveVendorCredit(pendingA.id, scopeB);
  assert.equal(resolvedFromB, null);
  const stillPending = await prisma.receivingDisposition.findUnique({ where: { id: pendingA.id } });
  assert.equal(stillPending?.status, 'PENDING_CREDIT');

  setScopeAuth({ id: admin.id, role: 'ADMIN' });
  setScopeCookie(storeB.id);
  const timelineB = await supplierActivityDb.listActivities({
    supplierId: supplier.id,
    types: null,
    cursor: null,
    limit: 50,
  });
  assert.equal(timelineB.some((row) => row.note?.includes(pendingA.id)), false);
  assert.equal(timelineB.some((row) => row.note?.includes(pendingB.id)), true);
  const variancesB = await supplierActivityDb.listVariances({
    supplierId: supplier.id,
    cursor: null,
    limit: 50,
  });
  assert.equal(variancesB.some((row) => row.itemName === 'A variance'), false);
  assert.equal(variancesB.some((row) => row.itemName === 'B variance'), true);
  const qualityB = await supplierActivityDb.listQuality({
    supplierId: supplier.id,
    cursor: null,
    limit: 50,
  });
  assert.equal(qualityB.some((row) => row.itemName === 'A quality'), false);
  assert.equal(qualityB.some((row) => row.itemName === 'B quality'), true);
  const creditsB = await supplierActivityDb.openCredits(supplier.id);
  assert.equal(creditsB.count, 1);
  assert.equal(creditsB.total, 10);

  const voidFromB = await supplierActivityDb.voidActivity({
    supplierId: supplier.id,
    activityId: creditA.id,
    voidedAt: new Date(),
    voidReason: 'cross-store',
  });
  assert.equal(voidFromB.outcome, 'missing');
  const creditAAfter = await prisma.supplierActivity.findUnique({ where: { id: creditA.id } });
  assert.equal(creditAAfter?.voidedAt, null);

  const analyticsB = await getVendorAnalyticsBundle({
    lookbackDays: 30,
    supplierId: supplier.id,
    storeScope: { kind: 'store', storeId: storeB.id, isDefaultStore: false },
  });
  const analyticsAll = await getVendorAnalyticsBundle({
    lookbackDays: 30,
    supplierId: supplier.id,
    storeScope: { kind: 'all' },
  });
  const analyticsA = await getVendorAnalyticsBundle({
    lookbackDays: 30,
    supplierId: supplier.id,
    storeScope: { kind: 'store', storeId: defaultStore.id, isDefaultStore: true },
  });
  assert.equal(analyticsB.recentPriceAlerts.some((row) => row.itemName === 'A variance'), false);
  assert.equal(analyticsB.recentPriceAlerts.some((row) => row.itemName === 'B variance'), true);
  assert.equal(
    analyticsAll.recentPriceAlerts.filter((row) => row.itemName === 'A variance' || row.itemName === 'B variance')
      .length,
    2
  );
  const scoreB = analyticsB.scorecards.find((row) => row.supplierId === supplier.id);
  const scoreAll = analyticsAll.scorecards.find((row) => row.supplierId === supplier.id);
  const scoreA = analyticsA.scorecards.find((row) => row.supplierId === supplier.id);
  assert.ok(scoreB && scoreAll && scoreA);
  assert.equal(scoreB.priceVarianceCount, 1);
  assert.equal(scoreAll.priceVarianceCount, 2);
  assert.equal(scoreA.priceVarianceCount, 1);
  assert.equal(scoreB.unmatchedLineCount, 1);
  assert.equal(scoreAll.unmatchedLineCount, 2);

  invalidateStoreStats();
  const statsB = await getStoreStats(null, { bypassCache: true }, {
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  const statsAll = await getStoreStats(null, { bypassCache: true }, { kind: 'all' });
  const statsA = await getStoreStats(null, { bypassCache: true }, {
    kind: 'store',
    storeId: defaultStore.id,
    isDefaultStore: true,
  });
  assert.ok((statsB.pendingApprovalsCount ?? 0) >= 1);
  assert.ok((statsAll.pendingApprovalsCount ?? 0) >= (statsB.pendingApprovalsCount ?? 0));
  assert.ok((statsA.pendingApprovalsCount ?? 0) >= 2);
  assert.equal(
    (statsA.pendingApprovalsCount ?? 0) + (statsB.pendingApprovalsCount ?? 0) >=
      (statsAll.pendingApprovalsCount ?? 0),
    true
  );
});

test('upsert does not move an existing disposition to another store', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-up-${randomUUID().slice(0, 8)}`, name: 'Upsert B' },
  });
  const admin = await prisma.user.create({
    data: {
      name: 'Upsert admin',
      email: `sr-up-${randomUUID().slice(0, 8)}@freshloop.test`,
      position: 'Owner',
      role: 'ADMIN',
      passwordHash: 'test',
    },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Upsert supplier ${Date.now()}` },
  });
  const logId = `upsert-${randomUUID()}`;
  t.after(async () => {
    clearScopeTestHooks();
    setReceivingStaffTestAuth(null);
    await prisma.supplierQualityEvent.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.receivingDisposition.deleteMany({ where: { externalLogId: logId } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: admin.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const original = await prisma.receivingDisposition.create({
    data: {
      externalLogId: logId,
      itemName: 'Original',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
      supplierId: supplier.id,
      storeId: defaultStore.id,
    },
  });
  const scopeB = scopeFor(storeB.id, defaultStore.id, true);
  await assert.rejects(
    () =>
      createReceivingDisposition(
        {
          externalLogId: logId,
          itemName: 'Updated',
          casesReceived: 3,
          caseCost: 4,
          reason: 'NOT_RECEIVED',
          supplierId: supplier.id,
        },
        scopeB
      ),
    (error: unknown) => error instanceof ReceivingDispositionNotFoundError && error.statusCode === 404
  );
  const row = await prisma.receivingDisposition.findUnique({ where: { externalLogId: logId } });
  assert.equal(row?.id, original.id);
  assert.equal(row?.storeId, defaultStore.id);
  assert.equal(row?.itemName, 'Original');
  assert.equal(row?.casesReceived, 1);
  assert.equal(row?.caseCost, 2);
  assert.equal(
    await prisma.supplierQualityEvent.count({ where: { receivingDispositionId: original.id } }),
    0
  );
  assert.equal(
    await prisma.supplierActivity.count({
      where: { supplierId: supplier.id, note: { contains: original.id } },
    }),
    0
  );

  setReceivingStaffTestAuth(async () => ({
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: 'ADMIN',
    position: admin.position,
    hourlyRate: null,
  }));
  setScopeAuth({ id: admin.id, role: 'ADMIN' });
  setScopeCookie(storeB.id);
  const response = await postReceivingDisposition(
    new NextRequest('http://localhost/api/receiving-dispositions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        externalLogId: logId,
        itemName: 'Updated',
        casesReceived: 3,
        caseCost: 4,
        reason: 'NOT_RECEIVED',
      }),
    })
  );
  assert.equal(response.status, 404);
  const body = (await response.json()) as { success?: boolean; error?: string };
  assert.equal(body.success, false);
  assert.equal(body.error, 'Disposition not found.');
  const unchanged = await prisma.receivingDisposition.findUnique({ where: { externalLogId: logId } });
  assert.equal(unchanged?.itemName, 'Original');
  assert.equal(unchanged?.storeId, defaultStore.id);
});

test('concurrent disposition inserts reject the other store and keep one row', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-race-${randomUUID().slice(0, 8)}`, name: 'Race B' },
  });
  const logId = `race-${randomUUID()}`;
  t.after(async () => {
    await prisma.receivingDisposition.deleteMany({ where: { externalLogId: logId } });
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const scopeA = scopeFor(defaultStore.id, defaultStore.id, true);
  const scopeB = scopeFor(storeB.id, defaultStore.id, true);
  const results = await Promise.allSettled([
    createReceivingDisposition(
      {
        externalLogId: logId,
        itemName: 'Race A',
        casesReceived: 1,
        caseCost: 2,
        reason: 'REMOVED',
      },
      scopeA
    ),
    createReceivingDisposition(
      {
        externalLogId: logId,
        itemName: 'Race B',
        casesReceived: 1,
        caseCost: 2,
        reason: 'REMOVED',
      },
      scopeB
    ),
  ]);
  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const rejection = rejected[0];
  assert.equal(rejection?.status, 'rejected');
  if (rejection?.status === 'rejected') {
    assert.equal(rejection.reason instanceof ReceivingDispositionNotFoundError, true);
    assert.equal((rejection.reason as ReceivingDispositionNotFoundError).statusCode, 404);
  }
  const rows = await prisma.receivingDisposition.findMany({ where: { externalLogId: logId } });
  assert.equal(rows.length, 1);
  const winner = fulfilled[0];
  assert.equal(winner?.status, 'fulfilled');
  if (winner?.status === 'fulfilled') {
    assert.equal(rows[0]?.itemName, winner.value.itemName);
  }
  assert.ok(rows[0]?.storeId === defaultStore.id || rows[0]?.storeId === storeB.id);
});

test('open vendor credit summary stays combined for all stores and scopes a concrete store', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-oc-${randomUUID().slice(0, 8)}`, name: 'Credits B' },
  });
  const supplier = await prisma.supplier.create({
    data: { name: `Open credit supplier ${Date.now()}` },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const beforeAll = await loadOpenVendorCreditsSummary({ kind: 'all' });
  const beforeB = await loadOpenVendorCreditsSummary({
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  const beforeDefault = await loadOpenVendorCreditsSummary({
    kind: 'store',
    storeId: defaultStore.id,
    isDefaultStore: true,
  });

  await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: 4,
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
      amount: 7,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      storeId: storeB.id,
    },
  });

  const allStores = await loadOpenVendorCreditsSummary({ kind: 'all' });
  const storeBOnly = await loadOpenVendorCreditsSummary({
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  const defaultOnly = await loadOpenVendorCreditsSummary({
    kind: 'store',
    storeId: defaultStore.id,
    isDefaultStore: true,
  });
  assert.equal(allStores.count, beforeAll.count + 2);
  assert.equal(Number((allStores.total - beforeAll.total).toFixed(2)), 11);
  assert.equal(storeBOnly.count, beforeB.count + 1);
  assert.equal(Number((storeBOnly.total - beforeB.total).toFixed(2)), 7);
  assert.equal(defaultOnly.count, beforeDefault.count + 1);
  assert.equal(Number((defaultOnly.total - beforeDefault.total).toFixed(2)), 4);
});

test('catalog merge relinks supplier records in both stores and clashes only within a store', { skip: ciOnly }, async (t) => {
  const defaultStore = await ensureDefaultStore();
  const storeB = await prisma.store.create({
    data: { slug: `sr-mg-${randomUUID().slice(0, 8)}`, name: 'Merge B' },
  });
  const stamp = `srmerge-${Date.now()}`;
  const target = await prisma.product.create({
    data: {
      name: `Merge tgt ${stamp}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
    },
  });
  const source = await prisma.product.create({
    data: {
      name: `Merge src ${stamp}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
    },
  });
  const supplier = await prisma.supplier.create({ data: { name: `Merge supplier ${stamp}` } });
  const invoiceA = await prisma.vendorInvoice.create({
    data: {
      vendorName: `Vendor A ${stamp}`,
      supplierId: supplier.id,
      invoiceDate: new Date(),
      totalAmount: 8,
      departmentBreakdown: {},
      storeId: defaultStore.id,
    },
  });
  const invoiceB = await prisma.vendorInvoice.create({
    data: {
      vendorName: `Vendor B ${stamp}`,
      supplierId: supplier.id,
      invoiceDate: new Date(),
      totalAmount: 9,
      departmentBreakdown: {},
      storeId: storeB.id,
    },
  });
  t.after(async () => {
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.priceVarianceLog.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.vendorInvoice.deleteMany({ where: { id: { in: [invoiceA.id, invoiceB.id] } } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: { in: [source.id, target.id] } } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const sourceA = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      productId: source.id,
      vendorInvoiceId: invoiceA.id,
      type: SupplierActivityType.PRICE_CHANGE,
      source: SupplierActivitySource.AUTO,
      storeId: defaultStore.id,
    },
  });
  const targetA = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      productId: target.id,
      vendorInvoiceId: invoiceA.id,
      type: SupplierActivityType.PRICE_CHANGE,
      source: SupplierActivitySource.AUTO,
      storeId: defaultStore.id,
    },
  });
  const sourceB = await prisma.supplierActivity.create({
    data: {
      supplierId: supplier.id,
      productId: source.id,
      vendorInvoiceId: invoiceB.id,
      type: SupplierActivityType.NOTE,
      source: SupplierActivitySource.MANUAL,
      note: 'store b',
      storeId: storeB.id,
    },
  });
  const varianceB = await prisma.priceVarianceLog.create({
    data: {
      supplierId: supplier.id,
      productId: source.id,
      vendorInvoiceId: invoiceB.id,
      itemName: 'Merge B',
      scannedUnitCost: 3,
      benchmarkCost: 2,
      variancePct: 50,
      thresholdPct: 8,
      source: 'OCR_SCAN',
      storeId: storeB.id,
    },
  });

  const result = await mergeCatalogProducts(prisma, {
    sourceProductId: source.id,
    targetProductId: target.id,
    actorRole: 'ADMIN',
  });
  assert.ok(result.droppedLinks >= 1);
  const remainingA = await prisma.supplierActivity.findMany({
    where: { supplierId: supplier.id, vendorInvoiceId: invoiceA.id },
  });
  assert.equal(remainingA.length, 1);
  assert.equal(remainingA[0]?.id, targetA.id);
  const movedB = await prisma.supplierActivity.findUnique({ where: { id: sourceB.id } });
  assert.equal(movedB?.productId, target.id);
  assert.equal(movedB?.storeId, storeB.id);
  const movedVariance = await prisma.priceVarianceLog.findUnique({ where: { id: varianceB.id } });
  assert.equal(movedVariance?.productId, target.id);
  const gone = await prisma.supplierActivity.findUnique({ where: { id: sourceA.id } });
  assert.equal(gone, null);
});

test('store stats pending credits stay combined when scope is all', { skip: ciOnly }, async () => {
  invalidateStoreStats();
  const combined = await prisma.receivingDisposition.count({
    where: { reason: 'NOT_RECEIVED', status: 'PENDING_CREDIT' },
  });
  const stats = await getStoreStats(null, { bypassCache: true }, { kind: 'all' });
  assert.equal(stats.pendingApprovalsCount, combined);
});
