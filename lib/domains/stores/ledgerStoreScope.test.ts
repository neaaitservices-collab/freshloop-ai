import assert from 'node:assert/strict';
import test from 'node:test';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';

test('scopeForStoreId maps non-default store in multi-store mode', () => {
  const base = {
    storeId: 'active',
    defaultStoreId: 'default',
    isDefaultStore: false,
    multiStore: true,
  };
  const scoped = scopeForStoreId('store-b', base);
  assert.equal(scoped.storeId, 'store-b');
  assert.equal(scoped.isDefaultStore, false);
  assert.equal(scoped.defaultStoreId, 'default');
});

test('scopeForStoreId is unchanged in single-store mode', () => {
  const base = {
    storeId: 'only',
    defaultStoreId: 'only',
    isDefaultStore: true,
    multiStore: false,
  };
  assert.deepEqual(scopeForStoreId('other', base), base);
});