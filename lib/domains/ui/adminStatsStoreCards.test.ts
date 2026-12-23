import assert from 'node:assert/strict';
import test from 'node:test';
import type { AllStoresRollupRow } from '@/lib/domains/stats/allStoresRollup';
import {
  formatStoreVariance,
  storeCardIsInactive,
  storeTotalStripText,
  storesCountLabel,
} from '@/lib/domains/ui/adminStatsStoreCards';

function row(partial: Partial<AllStoresRollupRow>): AllStoresRollupRow {
  return {
    storeId: 's1',
    name: 'Store',
    netSales: null,
    cogs: null,
    grossProfit: null,
    knownWaste: null,
    netCountVariance: null,
    inventoryOnHand: null,
    ...partial,
  };
}

test('storeCardIsInactive when all metrics null or zero', () => {
  assert.equal(storeCardIsInactive(row({})), true);
  assert.equal(
    storeCardIsInactive(
      row({
        netSales: 0,
        grossProfit: 0,
        knownWaste: 0,
        netCountVariance: 0,
        inventoryOnHand: 0,
      })
    ),
    true
  );
  assert.equal(
    storeCardIsInactive(row({ netSales: null, grossProfit: 0, knownWaste: null, netCountVariance: 0 })),
    true
  );
  assert.equal(storeCardIsInactive(row({ inventoryOnHand: 3196.82 })), false);
  assert.equal(storeCardIsInactive(row({ netSales: 1 })), false);
});

test('formatStoreVariance signs and null', () => {
  assert.equal(formatStoreVariance(null), '—');
  assert.equal(formatStoreVariance(0), '$0.00');
  assert.equal(formatStoreVariance(-3034.33), '−$3,034.33');
  assert.equal(formatStoreVariance(12.5), '+$12.50');
});

test('storeTotalStripText and storesCountLabel', () => {
  assert.equal(
    storeTotalStripText({ netSales: 240, grossProfit: 145.6 }),
    '$240.00 sales · $145.60 profit'
  );
  assert.equal(storesCountLabel(1), '1 location');
  assert.equal(storesCountLabel(2), '2 locations');
});