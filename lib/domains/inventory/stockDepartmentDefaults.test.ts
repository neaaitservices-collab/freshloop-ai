import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Department } from '@prisma/client';
import { departmentDefaultsForProduct } from '@/lib/domains/inventory/lots';
import { resolveEffectiveShelfLifeSettings } from '@/lib/domains/inventory/effectiveShelfLifeSettings';
import { resolveEffectiveShelfLifeForStockRow } from '@/lib/domains/inventory/stock';

describe('stock department defaults fallback', () => {
  test('legacy enum code resolves the same department defaults as lots lookup', () => {
    const lookup = {
      byId: new Map(),
      byCode: new Map([
        [
          'PRODUCE',
          {
            defaultRotationMode: 'EXPIRATION_DATE' as const,
            defaultShelfLifeDays: 12,
            defaultPullDays: 2,
          },
        ],
      ]),
    };

    const product = {
      departmentId: null,
      department: 'produce' as Department,
    };

    const fromLots = departmentDefaultsForProduct(product, lookup);
    assert.ok(fromLots);

    const productFields = {
      rotationMode: 'FRESHNESS_WINDOW' as const,
      rotationModeSetAt: null,
      shelfLifeDays: 7,
      shelfLifeSetAt: null,
      pullSensitivityDays: null,
    };

    const lotsEffective = resolveEffectiveShelfLifeSettings({
      product: productFields,
      department: fromLots,
      storePullDays: 3,
    });
    const stockEffective = resolveEffectiveShelfLifeForStockRow(
      {
        departmentId: null,
        department: 'produce',
        ...productFields,
      },
      3,
      lookup
    );

    assert.deepEqual(stockEffective, lotsEffective);
    assert.equal(stockEffective.rotationMode, 'EXPIRATION_DATE');
    assert.equal(stockEffective.shelfLifeDays, 12);
    assert.equal(stockEffective.pullDays, 2);
  });

  test('department id wins over enum code when both are present', () => {
    const lookup = {
      byId: new Map([
        [
          'dept-by-id',
          {
            defaultRotationMode: 'FRESHNESS_WINDOW' as const,
            defaultShelfLifeDays: 4,
            defaultPullDays: 1,
          },
        ],
      ]),
      byCode: new Map([
        [
          'PRODUCE',
          {
            defaultRotationMode: 'EXPIRATION_DATE' as const,
            defaultShelfLifeDays: 99,
            defaultPullDays: 9,
          },
        ],
      ]),
    };

    const defaults = departmentDefaultsForProduct(
      { departmentId: 'dept-by-id', department: Department.PRODUCE },
      lookup
    );
    assert.equal(defaults?.defaultShelfLifeDays, 4);

    const stockDefaults = resolveEffectiveShelfLifeForStockRow(
      {
        departmentId: 'dept-by-id',
        department: Department.PRODUCE,
        rotationMode: null,
        rotationModeSetAt: null,
        shelfLifeDays: null,
        shelfLifeSetAt: null,
        pullSensitivityDays: null,
      },
      3,
      lookup
    );
    assert.equal(stockDefaults.shelfLifeDays, 4);
  });
});