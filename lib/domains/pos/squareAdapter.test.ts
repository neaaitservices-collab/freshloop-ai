import assert from 'node:assert/strict';
import test from 'node:test';
import { mapSquareOrderLine } from '@/lib/domains/pos/square/adapter';

test('Square adapter maps order money to CAD PosSale fields', () => {
  const sale = mapSquareOrderLine({
    storeId: 'store-1',
    order: {
      id: 'order-9',
      closed_at: '2026-06-01T18:30:00Z',
      line_items: [],
    },
    line: {
      uid: 'line-1',
      catalog_object_id: 'cat-var-1',
      quantity: '2',
      total_money: { amount: 1000, currency: 'CAD' },
      total_tax_money: { amount: 0 },
      total_discount_money: { amount: 0 },
    },
    productId: 'prod-1',
    externalItemId: 'cat-var-1',
    isRefund: false,
  });
  assert.ok(sale);
  assert.equal(sale!.lineRevenueCad, 10);
  assert.equal(sale!.quantity, 2);
  assert.equal(sale!.externalOrderId, 'order-9');
  assert.equal(sale!.isRefund, false);
});

test('Square refund lines are flagged on the adapter', () => {
  const refund = mapSquareOrderLine({
    storeId: 'store-1',
    order: { id: 'order-9', created_at: '2026-06-01T18:30:00Z', line_items: [] },
    line: {
      uid: 'line-1',
      catalog_object_id: 'cat-var-1',
      quantity: '1',
      total_money: { amount: 500, currency: 'CAD' },
    },
    productId: 'prod-1',
    externalItemId: 'cat-var-1',
    isRefund: true,
  });
  assert.equal(refund?.isRefund, true);
});