import assert from 'node:assert/strict';
import test from 'node:test';
import { mapSquareReturnLineItem, mapSquareSaleLine } from '@/lib/domains/pos/square/returns';
import { squareLineRevenueCad, squareRefundExternalLineId } from '@/lib/domains/pos/square/lineRevenue';

test('Square adapter maps order money to CAD PosSale fields', () => {
  const sale = mapSquareSaleLine({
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
  const mapped = mapSquareSaleLine({
    storeId: 'store-1',
    order: { id: 'order-disc', closed_at: '2026-06-01T12:00:00Z', line_items: [] },
    line: { uid: 'disc-line', quantity: '1', ...line },
    productId: 'p1',
    externalItemId: 'cat-1',
  });
  assert.equal(mapped?.lineRevenueCad, 8);
});

test('Square return lines use return uid and return line uid', () => {
  assert.equal(squareRefundExternalLineId('ret-9', 'ret-line-1'), 'refund:ret-9:ret-line-1');
  const refund = mapSquareReturnLineItem({
    storeId: 'store-1',
    order: { id: 'order-9', updated_at: '2026-06-01T18:30:00Z', line_items: [] },
    returnUid: 'ret-9',
    returnLine: {
      uid: 'ret-line-1',
      catalog_object_id: 'cat-var-1',
      quantity: '1',
      total_money: { amount: 500, currency: 'CAD' },
    },
    productId: 'prod-1',
    externalItemId: 'cat-var-1',
  });
  assert.equal(refund?.isRefund, true);
  assert.equal(refund?.externalLineId, 'refund:ret-9:ret-line-1');
  assert.equal(refund?.quantity, 1);
});