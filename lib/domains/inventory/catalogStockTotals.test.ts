import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogStockTotals,
  formatCatalogStockBreakdown,
} from '@/lib/domains/inventory/catalogStockTotals';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function level(partial: Partial<StockLevel>): StockLevel {
  return {
    productId: 'p1',
    name: 'Item',
    onHand: 0,
    kitchenPrepQty: 0,
    ...partial,
  } as StockLevel;
}

test('catalogStockTotals sums all buckets with storage defaulting to 0', () => {
  const totals = catalogStockTotals(
    level({ onHand: 5, kitchenPrepQty: 2, productionQty: 3 })
  );
  assert.equal(totals.total, 10);
  assert.equal(totals.storage, 0);
});

test('catalogStockTotals includes storageQty when present', () => {
  const totals = catalogStockTotals(
    level({ onHand: 1, kitchenPrepQty: 1, productionQty: 1, storageQty: 4 })
  );
  assert.equal(totals.total, 7);
  assert.equal(totals.storage, 4);
});

test('formatCatalogStockBreakdown omits storage when zero', () => {
  const text = formatCatalogStockBreakdown(
    catalogStockTotals(level({ onHand: 2, kitchenPrepQty: 1, productionQty: 0 }))
  );
  assert.match(text, /Floor/);
  assert.doesNotMatch(text, /Storage/);
});

test('formatCatalogStockBreakdown includes storage when positive', () => {
  const text = formatCatalogStockBreakdown(
    catalogStockTotals(level({ onHand: 0, kitchenPrepQty: 0, productionQty: 0, storageQty: 3 }))
  );
  assert.match(text, /Storage/);
});