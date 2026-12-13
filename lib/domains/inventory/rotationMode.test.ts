import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inventoryLevelsPatchSchema } from '@/lib/security/schemas/inventory';
import {
  effectiveLotDaysRemaining,
  sortLotsForRotation,
} from '@/lib/domains/inventory/rotationMode';

function lot(
  receivedAt: Date,
  expirationDate: Date | null
): { receivedAt: Date; expirationDate: Date | null } {
  return { receivedAt, expirationDate };
}

describe('sortLotsForRotation', () => {
  test('FRESHNESS_WINDOW (FIFO) prefers older delivery over sooner expiry on a newer delivery', () => {
    const monday = new Date('2026-03-02T12:00:00.000Z');
    const wednesday = new Date('2026-03-04T12:00:00.000Z');
    const mondayExpiry = new Date('2026-03-07T12:00:00.000Z');
    const wednesdayExpiry = new Date('2026-03-05T12:00:00.000Z');
    const lots = [lot(wednesday, wednesdayExpiry), lot(monday, mondayExpiry)];
    const sorted = sortLotsForRotation(lots, 'FRESHNESS_WINDOW');
    assert.equal(sorted[0]?.receivedAt.getTime(), monday.getTime());
    assert.equal(sorted[1]?.receivedAt.getTime(), wednesday.getTime());
  });

  test('EXPIRATION_DATE (FEFO) prefers sooner printed expiry over older delivery', () => {
    const monday = new Date('2026-03-02T12:00:00.000Z');
    const wednesday = new Date('2026-03-04T12:00:00.000Z');
    const fridayExpiry = new Date('2026-03-06T12:00:00.000Z');
    const thursdayExpiry = new Date('2026-03-05T12:00:00.000Z');
    const lots = [lot(monday, fridayExpiry), lot(wednesday, thursdayExpiry)];
    const sorted = sortLotsForRotation(lots, 'EXPIRATION_DATE');
    assert.equal(sorted[0]?.receivedAt.getTime(), wednesday.getTime());
    assert.equal(sorted[1]?.receivedAt.getTime(), monday.getTime());
  });

  test('EXPIRATION_DATE ranks dated lots before null expiry', () => {
    const older = new Date('2026-03-01T12:00:00.000Z');
    const newer = new Date('2026-03-03T12:00:00.000Z');
    const expiry = new Date('2026-03-10T12:00:00.000Z');
    const lots = [lot(older, null), lot(newer, expiry)];
    const sorted = sortLotsForRotation(lots, 'EXPIRATION_DATE');
    assert.equal(sorted[0]?.expirationDate?.getTime(), expiry.getTime());
    assert.equal(sorted[1]?.expirationDate, null);
  });
});

describe('effectiveLotDaysRemaining', () => {
  const now = new Date('2026-03-10T00:00:00.000Z');
  const receivedAt = new Date('2026-03-08T00:00:00.000Z');
  const shelfLifeDays = 7;

  test('EXPIRATION_DATE uses expiry when present', () => {
    const expirationDate = new Date('2026-03-12T00:00:00.000Z');
    const days = effectiveLotDaysRemaining({
      receivedAt,
      expirationDate,
      shelfLifeDays,
      mode: 'EXPIRATION_DATE',
      now,
    });
    assert.equal(days, 2);
  });

  test('EXPIRATION_DATE falls back to receivedAt + shelf life when expiry is null', () => {
    const days = effectiveLotDaysRemaining({
      receivedAt,
      expirationDate: null,
      shelfLifeDays,
      mode: 'EXPIRATION_DATE',
      now,
    });
    assert.equal(days, 5);
  });

  test('FRESHNESS_WINDOW uses receivedAt + shelf life', () => {
    const days = effectiveLotDaysRemaining({
      receivedAt,
      expirationDate: new Date('2026-03-20T00:00:00.000Z'),
      shelfLifeDays,
      mode: 'FRESHNESS_WINDOW',
      now,
    });
    assert.equal(days, 5);
  });
});

describe('inventoryLevelsPatchSchema rotationMode', () => {
  test('accepts valid rotation modes', () => {
    for (const rotationMode of ['FRESHNESS_WINDOW', 'EXPIRATION_DATE'] as const) {
      const parsed = inventoryLevelsPatchSchema.parse({
        productId: 'prod_1',
        rotationMode,
        clientMutationId: 'mutation1',
      });
      assert.equal(parsed.rotationMode, rotationMode);
    }
  });

  test('rejects invalid rotation mode', () => {
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({
        productId: 'prod_1',
        rotationMode: 'FIFO',
        clientMutationId: 'mutation1',
      }).success,
      false
    );
  });
});