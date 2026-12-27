import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  isDatedProduct,
  isLotExpired,
  isSyntheticExpiration,
  prioritizeExpiredLotsFirst,
  resolveRotationModeWithDatedRule,
  SYNTHETIC_EXPIRATION,
} from '@/lib/domains/inventory/datedProductRotation';

describe('datedProductRotation helpers', () => {
  test('synthetic expiration is year 9999+', () => {
    assert.equal(isSyntheticExpiration(SYNTHETIC_EXPIRATION), true);
    assert.equal(isSyntheticExpiration(new Date('2026-01-01T00:00:00.000Z')), false);
  });

  test('isLotExpired ignores synthetic and future dates', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    assert.equal(isLotExpired({ expirationDate: SYNTHETIC_EXPIRATION }, now), false);
    assert.equal(
      isLotExpired({ expirationDate: new Date('2026-07-01T00:00:00.000Z') }, now),
      false
    );
    assert.equal(
      isLotExpired({ expirationDate: new Date('2026-06-01T00:00:00.000Z') }, now),
      true
    );
  });

  test('explicit product rotation wins over dated signals', () => {
    const mode = resolveRotationModeWithDatedRule({
      rotationMode: 'FRESHNESS_WINDOW',
      rotationModeSetAt: new Date('2026-01-01'),
      shelfLifeDays: 7,
      shelfLifeSetAt: new Date('2026-01-01'),
      department: null,
      hasDatedOpenLot: true,
    });
    assert.equal(mode, 'FRESHNESS_WINDOW');
  });

  test('undated product defaults to FIFO without explicit settings', () => {
    const mode = resolveRotationModeWithDatedRule({
      rotationMode: 'FRESHNESS_WINDOW',
      rotationModeSetAt: null,
      department: null,
      hasDatedOpenLot: false,
    });
    assert.equal(mode, 'FRESHNESS_WINDOW');
  });

  test('dated product without explicit rotation uses FEFO', () => {
    assert.equal(
      isDatedProduct({
        rotationMode: 'FRESHNESS_WINDOW',
        shelfLifeDays: 5,
        shelfLifeSetAt: new Date(),
        department: null,
      }),
      true
    );
    const mode = resolveRotationModeWithDatedRule({
      rotationMode: 'FRESHNESS_WINDOW',
      rotationModeSetAt: null,
      shelfLifeDays: 5,
      shelfLifeSetAt: new Date(),
      department: null,
    });
    assert.equal(mode, 'EXPIRATION_DATE');
  });

  test('prioritizeExpiredLotsFirst orders expired before fresh', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const fresh = {
      expirationDate: new Date('2026-08-01T00:00:00.000Z'),
      receivedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const expired = {
      expirationDate: new Date('2026-06-01T00:00:00.000Z'),
      receivedAt: new Date('2026-02-01T00:00:00.000Z'),
    };
    const ordered = prioritizeExpiredLotsFirst([fresh, expired], now);
    assert.equal(ordered[0], expired);
    assert.equal(ordered[1], fresh);
  });
});