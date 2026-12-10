import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aboveListOvercharge,
  computeAbovePriceListAlerts,
  isAboveActiveListCost,
} from '@/lib/domains/suppliers/abovePriceList';

test('isAboveActiveListCost respects 0.5% rounding band', () => {
  assert.equal(isAboveActiveListCost(10.06, 10), true);
  assert.equal(isAboveActiveListCost(10.04, 10), false);
  assert.equal(isAboveActiveListCost(10.05, 10), false);
});

test('aboveListOvercharge multiplies qty by unit delta', () => {
  assert.equal(aboveListOvercharge({ quantity: 4, invoiceUnitCost: 3, listUnitCost: 2 }), 4);
});

test('computeAbovePriceListAlerts matches on product id', () => {
  const alerts = computeAbovePriceListAlerts({
    listLines: [
      { productId: 'p1', supplierSku: null, rawName: 'Tomatoes', unitCost: 2, unit: 'units' },
    ],
    productNames: new Map([['p1', 'Tomatoes']]),
    lines: [{ productId: 'p1', quantity: 5, invoiceUnitCost: 2.5, invoiceUnit: 'units' }],
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]?.overcharge, 2.5);
});

test('computeAbovePriceListAlerts converts invoice unit to list unit', () => {
  const alerts = computeAbovePriceListAlerts({
    listLines: [
      { productId: 'p1', supplierSku: null, rawName: 'Flour', unitCost: 1, unit: 'lb' },
    ],
    productNames: new Map([['p1', 'Flour']]),
    lines: [{ productId: 'p1', quantity: 1, invoiceUnitCost: 2.204, invoiceUnit: 'kg' }],
  });
  assert.equal(alerts.length, 0);
});