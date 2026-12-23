import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import {
  assertCountRequestInStore,
  assertCountSessionInStore,
} from '@/lib/domains/stores/countStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';

const storeA = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  name: 'A',
  slug: 'a',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};
const storeB = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  name: 'B',
  slug: 'b',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};
const known = [storeA, storeB] as const;

test('assertCountSessionInStore: single-store is a no-op', () => {
  const scope = resolveOperationalStore({
    role: 'STORE_MANAGER',
    staffStoreId: storeB.id,
    activeStoreId: storeB.id,
    knownStores: [storeA],
    defaultStoreId: storeA.id,
  });
  assert.equal(scope.multiStore, false);
  assert.doesNotThrow(() => assertCountSessionInStore(storeB.id, scope));
});

test('assertCountSessionInStore: multi-store wrong store throws 404', () => {
  const scope = resolveOperationalStore({
    role: 'STORE_MANAGER',
    staffStoreId: storeA.id,
    activeStoreId: storeA.id,
    knownStores: known,
    defaultStoreId: storeA.id,
  });
  assert.throws(
    () => assertCountSessionInStore(storeB.id, scope),
    (error: unknown) =>
      error instanceof InventoryLedgerError &&
      error.code === 'COUNT_SESSION_NOT_FOUND' &&
      error.statusCode === 404
  );
});

test('assertCountRequestInStore: multi-store wrong store throws 404', () => {
  const scope = resolveOperationalStore({
    role: 'STORE_MANAGER',
    staffStoreId: storeB.id,
    activeStoreId: storeB.id,
    knownStores: known,
    defaultStoreId: storeA.id,
  });
  assert.throws(
    () => assertCountRequestInStore(storeA.id, scope),
    (error: unknown) =>
      error instanceof InventoryLedgerError && error.code === 'COUNT_REQUEST_NOT_FOUND'
  );
});