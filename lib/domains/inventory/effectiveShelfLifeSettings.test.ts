import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { resolveEffectiveShelfLifeSettings } from '@/lib/domains/inventory/effectiveShelfLifeSettings';

describe('effectiveShelfLifeSettings', () => {
  test('inherits department defaults when product overrides are unset', () => {
    const effective = resolveEffectiveShelfLifeSettings({
      product: {
        rotationMode: 'FRESHNESS_WINDOW',
        rotationModeSetAt: null,
        shelfLifeDays: 7,
        shelfLifeSetAt: null,
        pullSensitivityDays: null,
      },
      department: {
        defaultRotationMode: 'EXPIRATION_DATE',
        defaultShelfLifeDays: 5,
        defaultPullDays: 2,
      },
      storePullDays: 3,
    });
    assert.equal(effective.rotationMode, 'EXPIRATION_DATE');
    assert.equal(effective.rotationSource, 'department');
    assert.equal(effective.shelfLifeDays, 5);
    assert.equal(effective.shelfLifeSource, 'department');
    assert.equal(effective.pullDays, 2);
    assert.equal(effective.pullSource, 'department');
  });

  test('product overrides win when set_at timestamps are present', () => {
    const effective = resolveEffectiveShelfLifeSettings({
      product: {
        rotationMode: 'FRESHNESS_WINDOW',
        rotationModeSetAt: new Date(),
        shelfLifeDays: 3,
        shelfLifeSetAt: new Date(),
        pullSensitivityDays: 4,
      },
      department: {
        defaultRotationMode: 'EXPIRATION_DATE',
        defaultShelfLifeDays: 5,
        defaultPullDays: 2,
      },
      storePullDays: 3,
    });
    assert.equal(effective.rotationMode, 'FRESHNESS_WINDOW');
    assert.equal(effective.rotationSource, 'product');
    assert.equal(effective.shelfLifeDays, 3);
    assert.equal(effective.shelfLifeSource, 'product');
    assert.equal(effective.pullDays, 4);
    assert.equal(effective.pullSource, 'product');
  });

  test('reset to department uses dept row after clearing override fields', () => {
    const effective = resolveEffectiveShelfLifeSettings({
      product: {
        rotationMode: 'EXPIRATION_DATE',
        rotationModeSetAt: null,
        shelfLifeDays: 99,
        shelfLifeSetAt: null,
        pullSensitivityDays: null,
      },
      department: {
        defaultRotationMode: 'FRESHNESS_WINDOW',
        defaultShelfLifeDays: 6,
        defaultPullDays: 3,
      },
      storePullDays: 4,
    });
    assert.equal(effective.rotationMode, 'FRESHNESS_WINDOW');
    assert.equal(effective.shelfLifeDays, 6);
    assert.equal(effective.pullDays, 3);
  });

  test('legacy FEFO rows stay explicit after migration backfill timestamps', () => {
    const afterBackfill = resolveEffectiveShelfLifeSettings({
      product: {
        rotationMode: 'EXPIRATION_DATE',
        rotationModeSetAt: new Date('2026-12-13T00:00:00.000Z'),
        shelfLifeDays: 7,
        shelfLifeSetAt: null,
        pullSensitivityDays: null,
      },
      department: {
        defaultRotationMode: 'FRESHNESS_WINDOW',
        defaultShelfLifeDays: 4,
        defaultPullDays: 2,
      },
      storePullDays: 3,
    });
    assert.equal(afterBackfill.rotationMode, 'EXPIRATION_DATE');
    assert.equal(afterBackfill.rotationSource, 'product');
  });

  test('falls back to FIFO and store pull when department is missing', () => {
    const effective = resolveEffectiveShelfLifeSettings({
      product: {
        rotationMode: 'EXPIRATION_DATE',
        rotationModeSetAt: null,
        shelfLifeDays: 7,
        shelfLifeSetAt: null,
        pullSensitivityDays: null,
      },
      department: null,
      storePullDays: 3,
    });
    assert.equal(effective.rotationMode, 'FRESHNESS_WINDOW');
    assert.equal(effective.rotationSource, 'default');
    assert.equal(effective.shelfLifeDays, null);
    assert.equal(effective.shelfLifeSource, 'unset');
    assert.equal(effective.pullDays, 3);
    assert.equal(effective.pullSource, 'store');
  });
});