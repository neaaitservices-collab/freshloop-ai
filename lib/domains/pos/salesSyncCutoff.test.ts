import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { filterPosSalesBySyncFrom } from '@/lib/domains/pos/salesSyncCutoff';
import type { PosSale } from '@/lib/domains/pos/types';

function sale(soldAt: Date): PosSale {
  return {
    storeId: 'store',
    productId: 'p1',
    externalItemId: 'item',
    externalOrderId: 'order',
    externalLineId: 'line',
    quantity: 1,
    unitLabel: 'ea',
    lineRevenueCad: 1,
    soldAt,
    isRefund: false,
  };
}

describe('salesSyncCutoff', () => {
  test('null cutoff keeps all sales', () => {
    const rows = [sale(new Date('2026-01-01T00:00:00Z')), sale(new Date('2026-02-01T00:00:00Z'))];
    const { kept, skippedBeforeCutoff } = filterPosSalesBySyncFrom(rows, null);
    assert.equal(skippedBeforeCutoff, 0);
    assert.equal(kept.length, 2);
  });

  test('orders before cutoff are skipped', () => {
    const cutoff = new Date('2026-01-15T00:00:00Z');
    const rows = [
      sale(new Date('2026-01-10T00:00:00Z')),
      sale(new Date('2026-01-15T00:00:00Z')),
      sale(new Date('2026-01-20T00:00:00Z')),
    ];
    const { kept, skippedBeforeCutoff } = filterPosSalesBySyncFrom(rows, cutoff);
    assert.equal(skippedBeforeCutoff, 1);
    assert.equal(kept.length, 2);
  });
});