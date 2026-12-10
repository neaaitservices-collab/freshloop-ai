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

test('label settings persist per store and default to legacy layout', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('integration database not configured');
    return;
  }

  const store = await prisma.store.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  assert.ok(store, 'seed store required');

  await prisma.labelSetting.deleteMany({ where: { storeId: store.id } });
  invalidateLabelSettingsCache();

  const baseline = await getStoreLabelSettings();
  assert.ok(baseline);
  assert.equal(baseline!.showBarcode, DEFAULT_STORE_LABEL_SETTINGS.showBarcode);
  assert.equal(baseline!.sizePreset, DEFAULT_STORE_LABEL_SETTINGS.sizePreset);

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

  t.after(async () => {
    await prisma.labelSetting.deleteMany({ where: { storeId: store.id } });
    invalidateLabelSettingsCache();
  });
});