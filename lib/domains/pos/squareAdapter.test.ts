import assert from 'node:assert/strict';
import test from 'node:test';
import { mapSquareOrderLine } from '@/lib/domains/pos/square/adapter';
import { squareLineRevenueCad, squareRefundExternalLineId } from '@/lib/domains/pos/square/lineRevenue';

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
  assert.equal(sale!.externalLineId, 'line-1');
  assert.equal(sale!.isRefund, false);
});

test('discounted Square line uses net total without subtracting discount twice', () => {
  const line = {
    total_money: { amount: 800, currency: 'CAD' },
    total_tax_money: { amount: 0 },
    total_discount_money: { amount: 200, currency: 'CAD' },
  };
  assert.equal(squareLineRevenueCad(line), 8);
  const mapped = mapSquareOrderLine({
    storeId: 'store-1',
    order: { id: 'order-disc', closed_at: '2026-06-01T12:00:00Z', line_items: [] },
    line: { uid: 'disc-line', quantity: '1', ...line },
    productId: 'p1',
    externalItemId: 'cat-1',
    isRefund: false,
  });
  assert.equal(mapped?.lineRevenueCad, 8);
});

test('Square refund lines use a distinct external_line_id', () => {
  assert.equal(squareRefundExternalLineId('line-1', 'rf-9'), 'refund:rf-9:line-1');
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
    refundId: 'rf-9',
  });
  assert.equal(refund?.isRefund, true);
  assert.equal(refund?.externalLineId, 'refund:rf-9:line-1');
});