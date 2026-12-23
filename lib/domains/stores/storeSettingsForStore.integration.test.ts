import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { upsertStoreSettingForStore } from '@/lib/domains/stores/storeSettingsForStore';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';

test('Store #2 settings row does not change findLatestStoreSetting pinned default', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const before = await findLatestStoreSetting();
  const storeB = stores[1]!;
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: stores[0]!.id,
    activeStoreId: storeB.id,
    knownStores: stores,
    defaultStoreId: stores[0]!.id,
  });
  const uniqueName = `Store B only ${Date.now()}`;
  const saved = await upsertStoreSettingForStore(
    storeB.id,
    {
      storeName: uniqueName,
      targetWastePct: before?.targetWastePct ?? 2.5,
      scrapBucketVolumeL: before?.scrapBucketVolumeL ?? 20,
      estimatedWeightPerLiterKg: before?.estimatedWeightPerLiterKg ?? 0.65,
      defaultScrapCostPerKg: before?.defaultScrapCostPerKg ?? 3.5,
      defaultLaborRatePerHour: before?.defaultLaborRatePerHour ?? 17.6,
      pullSensitivityDays: before?.pullSensitivityDays ?? 3,
      costGuardrailVariancePct: before?.costGuardrailVariancePct ?? 20,
      defaultParCases: before?.defaultParCases ?? 2,
    },
    scope
  );
  t.after(async () => {
    await prisma.storeSetting.deleteMany({ where: { id: saved.id, storeId: storeB.id } });
  });

  const after = await findLatestStoreSetting();
  assert.notEqual(after?.storeName, uniqueName);
  assert.equal(after?.storeName, before?.storeName);
});