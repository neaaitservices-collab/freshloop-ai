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
import {
  ensureLabelSettingsFixtureSetting,
  ensureLabelSettingsFixtureStore,
} from '@/lib/domains/labels/testStoreFixture';

/** Bump this fixture setting so resolveInventoryStoreId returns its store. */
async function pinActiveStore(settingId: string, storeId: string): Promise<string> {
  const bumped = await prisma.storeSetting.update({
    where: { id: settingId },
    data: { storeId },
    select: { storeId: true },
  });
  if (!bumped.storeId) {
    throw new Error('label settings fixture setting is missing storeId');
  }
  return bumped.storeId;
}

test('label settings persist per store and default to legacy layout', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('integration database not configured');
    return;
  }

  const store = await ensureLabelSettingsFixtureStore();
  const setting = await ensureLabelSettingsFixtureSetting(store.id);

  await prisma.labelSetting.deleteMany({ where: { storeId: store.id } });
  invalidateLabelSettingsCache();

  t.after(() => {
    invalidateLabelSettingsCache();
  });

  await pinActiveStore(setting.id, store.id);
  invalidateLabelSettingsCache();
  assert.equal(await resolveInventoryStoreId(), store.id);

  const baseline = await getStoreLabelSettings();
  assert.ok(baseline);
  assert.equal(baseline!.showBarcode, DEFAULT_STORE_LABEL_SETTINGS.showBarcode);
  assert.equal(baseline!.sizePreset, DEFAULT_STORE_LABEL_SETTINGS.sizePreset);

  await pinActiveStore(setting.id, store.id);
  invalidateLabelSettingsCache();
  const saved = await saveStoreLabelSettings({
    ...DEFAULT_STORE_LABEL_SETTINGS,
    showBarcode: false,
    showBatch: true,
  });
  assert.ok(saved);
  assert.equal(saved!.showBarcode, false);
  assert.equal(saved!.showBatch, true);

  await pinActiveStore(setting.id, store.id);
  invalidateLabelSettingsCache();
  const loaded = await getStoreLabelSettings();
  assert.equal(loaded?.showBarcode, false);
  assert.equal(loaded?.showBatch, true);
});
