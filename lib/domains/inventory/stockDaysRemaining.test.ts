import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { stockDaysRemainingFromCatalogRow } from '@/lib/domains/inventory/stock';

const MS_PER_DAY = 86_400_000;

describe('stockDaysRemainingFromCatalogRow', () => {
  test('FRESHNESS_WINDOW uses oldest open lot, not the latest receipt', () => {
    const now = new Date('2026-03-10T12:00:00.000Z');
    const oldestOpenLotReceivedAt = new Date(now.getTime() - 6 * MS_PER_DAY);
    const lastReceiptAt = now;
    const days = stockDaysRemainingFromCatalogRow(
      {
        shelfLifeDays: 7,
        rotationMode: 'FRESHNESS_WINDOW',
        oldestOpenLotReceivedAt,
        lastReceiptAt,
        expirationDate: null,
      },
      now
    );
    assert.equal(days, 1);
  });

  test('FRESHNESS_WINDOW falls back to lastReceiptAt when no open lots', () => {
    const now = new Date('2026-03-10T12:00:00.000Z');
    const lastReceiptAt = new Date(now.getTime() - 2 * MS_PER_DAY);
    const days = stockDaysRemainingFromCatalogRow(
      {
        shelfLifeDays: 7,
        rotationMode: 'FRESHNESS_WINDOW',
        oldestOpenLotReceivedAt: null,
        lastReceiptAt,
        expirationDate: null,
      },
      now
    );
    assert.equal(days, 5);
  });

  test('EXPIRATION_DATE uses printed expiration date', () => {
    const now = new Date('2026-03-10T00:00:00.000Z');
    const expirationDate = new Date('2026-03-12T00:00:00.000Z');
    const days = stockDaysRemainingFromCatalogRow(
      {
        shelfLifeDays: 7,
        rotationMode: 'EXPIRATION_DATE',
        oldestOpenLotReceivedAt: new Date('2026-03-01T00:00:00.000Z'),
        lastReceiptAt: new Date('2026-03-09T00:00:00.000Z'),
        expirationDate,
      },
      now
    );
    assert.equal(days, 2);
  });
});