import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import {
  getStoreLabelSettings,
  invalidateLabelSettingsCache,
  saveStoreLabelSettings,
} from '@/lib/domains/labels/labelSettings';
import { DEFAULT_STORE_LABEL_SETTINGS } from '@/lib/domains/labels/labelSettingsTypes';
import { resolveInventoryStoreId } from '@/lib/domains/manufacturing/prepIngredientOptions';
import { ensureCountSessionsFixtureStore } from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { LABEL_SETTINGS_FIXTURE_STORE_SLUG } from '@/lib/domains/labels/testStoreFixture';

test('label settings persist per store and default to legacy layout', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('integration database not configured');
    return;
  }

  const store = await ensureCountSessionsFixtureStore();
  // Count sessions owns callerStoreId(); move any other fixture store forward (stale CI rows included).
  await prisma.store.updateMany({
    where: { slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG },
    data: { createdAt: new Date(86_400_000) },
  });

  await prisma.labelSetting.deleteMany({ where: { storeId: store.id } });
  invalidateLabelSettingsCache();

  t.after(() => {
    invalidateLabelSettingsCache();
  });

  assert.equal(await resolveInventoryStoreId(), store.id);

  const baseline = await getStoreLabelSettings();
  assert.ok(baseline);
  assert.equal(baseline!.showBarcode, DEFAULT_STORE_LABEL_SETTINGS.showBarcode);
  assert.equal(baseline!.sizePreset, DEFAULT_STORE_LABEL_SETTINGS.sizePreset);

  invalidateLabelSettingsCache();
  const saved = await saveStoreLabelSettings({
    ...DEFAULT_STORE_LABEL_SETTINGS,
    showBarcode: false,
    showBatch: true,
  });
  assert.ok(saved);
  assert.equal(saved!.showBarcode, false);
  assert.equal(saved!.showBatch, true);

  invalidateLabelSettingsCache();
  const loaded = await getStoreLabelSettings();
  assert.equal(loaded?.showBarcode, false);
  assert.equal(loaded?.showBatch, true);
});