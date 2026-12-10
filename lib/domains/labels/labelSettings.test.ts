import assert from 'node:assert/strict';
import test from 'node:test';
import { labelDimensionsMm, labelPageSizeCss } from '@/lib/domains/labels/labelPresets';
import {
  DEFAULT_STORE_LABEL_SETTINGS,
  LABEL_SIZE_PRESETS,
} from '@/lib/domains/labels/labelSettingsTypes';
import { parseLabelSettingsPatch } from '@/lib/domains/labels/parseLabelSettings';

test('default label settings match the legacy deli tag fields', () => {
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.sizePreset, 'legacy');
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.logoPosition, 'none');
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showName, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showPrice, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showUnitPrice, false);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showIngredients, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showAllergens, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showMadeOn, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showBestBefore, false);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showBatch, false);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showBarcode, true);
  assert.equal(DEFAULT_STORE_LABEL_SETTINGS.showName && DEFAULT_STORE_LABEL_SETTINGS.showPrice, true);
});

test('label size presets include every store option', () => {
  assert.deepEqual(LABEL_SIZE_PRESETS, [
    'legacy',
    '2x1',
    '2.25x1.25',
    '3x2',
    '4x2',
    '4x3',
    'custom',
  ]);
  assert.equal(labelPageSizeCss(DEFAULT_STORE_LABEL_SETTINGS), null);
  assert.deepEqual(labelDimensionsMm({ ...DEFAULT_STORE_LABEL_SETTINGS, sizePreset: '2x1' }), {
    widthMm: 50.8,
    heightMm: 25.4,
  });
});

test('parseLabelSettingsPatch rejects logoPath in JSON and requires custom mm', () => {
  const rejected = parseLabelSettingsPatch({ logoPath: 'x' });
  assert.ok('error' in rejected);
  const customMissing = parseLabelSettingsPatch({ sizePreset: 'custom' });
  assert.ok('error' in customMissing);
  const ok = parseLabelSettingsPatch({
    sizePreset: 'custom',
    customWidthMm: 80,
    customHeightMm: 40,
    showBarcode: false,
  });
  assert.ok('settings' in ok);
  assert.equal(ok.settings.showBarcode, false);
});