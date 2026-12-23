import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';

const stores: StoreSummary[] = [
  {
    id: 'store-a',
    slug: 'alpha',
    name: 'Alpha',
    timezone: 'America/Toronto',
    hasRetailFloor: true,
    canTransferOut: false,
    createdAt: new Date('2024-01-01'),
  },
  {
    id: 'store-b',
    slug: 'beta',
    name: 'Beta',
    timezone: 'America/Toronto',
    hasRetailFloor: true,
    canTransferOut: false,
    createdAt: new Date('2024-02-01'),
  },
];

test('resolveActiveStore: non-admin locked to staff storeId', () => {
  assert.equal(
    resolveActiveStore({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-b',
      cookieStoreId: 'store-a',
      paramStoreId: 'store-a',
      knownStores: stores,
    }),
    'store-b'
  );
});

test('resolveActiveStore: non-admin null staffStoreId uses default store', () => {
  assert.equal(
    resolveActiveStore({
      role: 'FLOOR_STAFF',
      staffStoreId: null,
      cookieStoreId: 'store-b',
      paramStoreId: 'store-b',
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: non-admin ignores cookie and param', () => {
  assert.equal(
    resolveActiveStore({
      role: 'RECEIVING_CLERK',
      staffStoreId: 'store-a',
      cookieStoreId: 'store-b',
      paramStoreId: 'store-b',
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: admin uses valid cookie', () => {
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: 'store-b',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-b'
  );
});

test('resolveActiveStore: admin invalid cookie falls back to default', () => {
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: 'missing',
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: admin no cookie uses valid staff store then default', () => {
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: 'store-b',
      cookieStoreId: null,
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-b'
  );
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: null,
      paramStoreId: null,
      knownStores: stores,
    }),
    'store-a'
  );
});

test('resolveActiveStore: admin param when cookie absent', () => {
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: null,
      paramStoreId: 'store-b',
      knownStores: stores,
    }),
    'store-b'
  );
});

test('resolveActiveStore: no stores returns null', () => {
  assert.equal(
    resolveActiveStore({
      role: 'ADMIN',
      staffStoreId: null,
      cookieStoreId: null,
      paramStoreId: null,
      knownStores: [],
    }),
    null
  );
});