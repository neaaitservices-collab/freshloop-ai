import assert from 'node:assert/strict';
import test from 'node:test';
import { matchPriceListRow } from '@/lib/domains/suppliers/priceListMatch';

const catalog = [
  { id: 'p1', name: 'Roma tomatoes', barcode: '12345' },
  { id: 'p2', name: 'Iceberg lettuce', barcode: null },
];

test('matchPriceListRow prefers barcode sku hit', () => {
  const hit = matchPriceListRow({
    row: {
      line: 2,
      supplierSku: '12345',
      rawName: 'Mystery',
      packDescription: null,
      unitCost: 1,
      unit: 'units',
    },
    links: [],
    catalog,
  });
  assert.equal(hit.productId, 'p1');
  assert.equal(hit.matchSource, 'barcode');
});

test('matchPriceListRow falls back to fuzzy name', () => {
  const hit = matchPriceListRow({
    row: {
      line: 2,
      supplierSku: null,
      rawName: 'Iceberg lettuce',
      packDescription: null,
      unitCost: 1,
      unit: 'units',
    },
    links: [],
    catalog,
  });
  assert.equal(hit.productId, 'p2');
  assert.equal(hit.matchSource, 'name');
});