import assert from 'node:assert/strict';
import test from 'node:test';
import { isIndexedAutoPriceChange } from '@/lib/domains/catalog/supplierActivityMergeDedupe';

test('isIndexedAutoPriceChange is true only for AUTO PRICE_CHANGE rows in the partial index', () => {
  assert.equal(
    isIndexedAutoPriceChange({
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      note: null,
      productId: 'p1',
      vendorInvoiceId: 'inv1',
    }),
    true
  );
  assert.equal(
    isIndexedAutoPriceChange({
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      note: null,
      productId: 'p1',
      vendorInvoiceId: null,
    }),
    false
  );
  assert.equal(
    isIndexedAutoPriceChange({
      type: 'PRICE_CHANGE',
      source: 'AUTO',
      note: 'spike',
      productId: 'p1',
      vendorInvoiceId: 'inv1',
    }),
    false
  );
  assert.equal(
    isIndexedAutoPriceChange({
      type: 'PRICE_CHANGE',
      source: 'MANUAL',
      note: null,
      productId: 'p1',
      vendorInvoiceId: 'inv1',
    }),
    false
  );
  assert.equal(
    isIndexedAutoPriceChange({
      type: 'CREDIT',
      source: 'AUTO',
      note: null,
      productId: 'p1',
      vendorInvoiceId: 'inv1',
    }),
    false
  );
});