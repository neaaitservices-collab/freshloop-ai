import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mergeSupplierRecordWhere,
  supplierRecordOperationalWhere,
  supplierRecordOwnsRow,
  supplierRecordStatsWhere,
  supplierRecordStoreStamp,
} from '@/lib/domains/stores/supplierRecordStoreScope';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

const single: OperationalStoreScope = {
  storeId: 'store-1',
  defaultStoreId: 'store-1',
  isDefaultStore: true,
  multiStore: false,
};

const store1: OperationalStoreScope = {
  storeId: 'store-1',
  defaultStoreId: 'store-1',
  isDefaultStore: true,
  multiStore: true,
};

const store2: OperationalStoreScope = {
  storeId: 'store-2',
  defaultStoreId: 'store-1',
  isDefaultStore: false,
  multiStore: true,
};

test('single-store operational filter is omitted', () => {
  assert.equal(supplierRecordOperationalWhere(single), undefined);
  assert.equal(supplierRecordOwnsRow('store-2', single), true);
  assert.equal(supplierRecordOwnsRow(null, single), true);
});

test('default store includes NULL store_id rows', () => {
  assert.deepEqual(supplierRecordOperationalWhere(store1), {
    OR: [{ storeId: 'store-1' }, { storeId: { equals: null } }],
  });
  assert.equal(supplierRecordOwnsRow(null, store1), true);
  assert.equal(supplierRecordOwnsRow('store-1', store1), true);
  assert.equal(supplierRecordOwnsRow('store-2', store1), false);
});

test('store 2 matches only its own store_id', () => {
  assert.deepEqual(supplierRecordOperationalWhere(store2), { storeId: 'store-2' });
  assert.equal(supplierRecordOwnsRow('store-2', store2), true);
  assert.equal(supplierRecordOwnsRow('store-1', store2), false);
  assert.equal(supplierRecordOwnsRow(null, store2), false);
});

test('stats all-stores omits the filter and a concrete store matches operational rules', () => {
  assert.equal(supplierRecordStatsWhere({ kind: 'all' }), undefined);
  assert.deepEqual(
    supplierRecordStatsWhere({ kind: 'store', storeId: 'store-1', isDefaultStore: true }),
    { OR: [{ storeId: 'store-1' }, { storeId: { equals: null } }] }
  );
  assert.deepEqual(
    supplierRecordStatsWhere({ kind: 'store', storeId: 'store-2', isDefaultStore: false }),
    { storeId: 'store-2' }
  );
});

test('merge keeps the base where when no store filter applies', () => {
  const base = { reason: 'NOT_RECEIVED' };
  assert.equal(mergeSupplierRecordWhere(base, undefined), base);
  assert.deepEqual(mergeSupplierRecordWhere(base, { storeId: 'store-2' }), {
    AND: [base, { storeId: 'store-2' }],
  });
});

test('stamp helper writes a trimmed store id and skips blanks', () => {
  assert.deepEqual(supplierRecordStoreStamp(' store-2 '), { storeId: 'store-2' });
  assert.deepEqual(supplierRecordStoreStamp(null), {});
  assert.deepEqual(supplierRecordStoreStamp('  '), {});
});
