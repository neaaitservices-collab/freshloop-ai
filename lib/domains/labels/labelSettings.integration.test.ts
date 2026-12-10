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

async function pinActiveStore(settingId: string): Promise<string> {
  const bumped = await prisma.storeSetting.update({
    where: { id: settingId },
    data: { updatedAt: new Date() },
    select: { storeId: true },
  });
  if (!bumped.storeId) {
    throw new Error('integration store setting is missing storeId');
  }
  return bumped.storeId;
}

test('label settings persist per store and default to legacy layout', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('integration database not configured');
    return;
  }

  const stamp = `label-settings-${Date.now()}`;
  const store = await prisma.store.create({
    data: { slug: stamp, name: 'Label settings integration store' },
  });
  const setting = await prisma.storeSetting.create({
    data: {
      storeName: 'Label integration setting',
      storeId: store.id,
    },
  });

  invalidateLabelSettingsCache();

  t.after(async () => {
    await prisma.labelSetting.deleteMany({ where: { storeId: store.id } });
    await prisma.storeSetting.delete({ where: { id: setting.id } });
    await prisma.store.delete({ where: { id: store.id } });
    invalidateLabelSettingsCache();
  });

  await pinActiveStore(setting.id);
  invalidateLabelSettingsCache();
  assert.equal(await resolveInventoryStoreId(), store.id);

  const baseline = await getStoreLabelSettings();
  assert.ok(baseline);
  assert.equal(baseline!.showBarcode, DEFAULT_STORE_LABEL_SETTINGS.showBarcode);
  assert.equal(baseline!.sizePreset, DEFAULT_STORE_LABEL_SETTINGS.sizePreset);

  await pinActiveStore(setting.id);
  invalidateLabelSettingsCache();
  const saved = await saveStoreLabelSettings({
    ...DEFAULT_STORE_LABEL_SETTINGS,
    showBarcode: false,
    showBatch: true,
  });
  assert.ok(saved);
  assert.equal(saved!.showBarcode, false);
  assert.equal(saved!.showBatch, true);

  await pinActiveStore(setting.id);
  invalidateLabelSettingsCache();
  const loaded = await getStoreLabelSettings();
  assert.equal(loaded?.showBarcode, false);
  assert.equal(loaded?.showBatch, true);
});