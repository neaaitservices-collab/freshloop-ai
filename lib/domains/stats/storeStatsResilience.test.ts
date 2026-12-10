import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { unexplainedLossSinceLastApprovedCount } from '@/lib/domains/inventory/countSessions/lossReport';
import { loadSafeOverviewCount } from '@/lib/domains/stats/storeStats';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

test('loadSafeOverviewCount logs and returns null when the query throws', async () => {
  const out = await loadSafeOverviewCount('test.scope', async () => {
    throw new Error('COUNT_LOSS unavailable');
  });
  assert.equal(out, null);
});

const hasDb = canRunDbIntegrationTests();

test('loadStoreStats wraps sprint 4 overview metrics in loadSafeOverviewCount', () => {
  const src = readFileSync('lib/domains/stats/storeStats.ts', 'utf8');
  assert.match(src, /loadSafeOverviewCount\('store-stats\.unexplained-loss-last-count'/);
  assert.match(src, /loadSafeOverviewCount\('store-stats\.pending-approvals'/);
});

test('unexplained loss overview metric returns null when count query throws', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  if (!prisma.countSession || typeof prisma.countSession.findFirst !== 'function') {
    t.skip('countSession delegate missing on Prisma client.');
    return;
  }

  const delegate = prisma.countSession as { findFirst: typeof prisma.countSession.findFirst };
  const originalFindFirst = delegate.findFirst.bind(delegate);
  delegate.findFirst = (async () => {
    throw new Error('count_sessions missing');
  }) as unknown as typeof delegate.findFirst;
  t.after(() => {
    delegate.findFirst = originalFindFirst;
  });

  const value = await loadSafeOverviewCount('store-stats.unexplained-loss-last-count', () =>
    unexplainedLossSinceLastApprovedCount()
  );
  assert.equal(value, null);

  const { getStoreStats, invalidateStoreStats } = await import('@/lib/domains/stats/storeStats');
  invalidateStoreStats();
  const stats = await getStoreStats();
  assert.equal(stats.unexplainedLossLastCount, null);
  assert.ok(Number.isFinite(stats.inventoryValue));
});