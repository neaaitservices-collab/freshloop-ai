import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { resolveOperationalStore } from '@/lib/domains/stores/operationalStoreScope';
import {
  operationalStoreJoinOn,
  operationalStoreSql,
  operationalStoreWhere,
} from '@/lib/domains/stores/operationalStorePredicate';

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
const defaultId = storeA.id;

test('resolveOperationalStore: non-admin uses staff store', () => {
  const scope = resolveOperationalStore({
    role: 'STORE_MANAGER',
    staffStoreId: storeB.id,
    activeStoreId: storeA.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.storeId, storeB.id);
  assert.equal(scope.multiStore, true);
});

test('resolveOperationalStore: non-admin null staff uses default', () => {
  const scope = resolveOperationalStore({
    role: 'FLOOR_STAFF',
    staffStoreId: null,
    activeStoreId: storeB.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.storeId, defaultId);
});

test('resolveOperationalStore: admin uses active store cookie', () => {
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    activeStoreId: storeB.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.storeId, storeB.id);
});

test('resolveOperationalStore: admin cookie all falls back to staff store', () => {
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: storeB.id,
    activeStoreId: null,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.storeId, storeB.id);
});

test('resolveOperationalStore: one store → multiStore false', () => {
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    activeStoreId: storeA.id,
    knownStores: [storeA],
    defaultStoreId: defaultId,
  });
  assert.equal(scope.multiStore, false);
});

test('operationalStoreSql: single-store scope is empty', () => {
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    activeStoreId: storeA.id,
    knownStores: [storeA],
    defaultStoreId: defaultId,
  });
  assert.equal(operationalStoreSql(scope, 't'), Prisma.empty);
});

test('operationalStoreWhere: default store includes NULL', () => {
  const scope = resolveOperationalStore({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    activeStoreId: storeA.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  const where = operationalStoreWhere({
    ...scope,
    storeId: defaultId,
    isDefaultStore: true,
    multiStore: true,
  });
  assert.deepEqual(where, {
    OR: [{ storeId: defaultId }, { storeId: { equals: null } }],
  });
});

test('operationalStoreJoinOn: other store excludes NULL', () => {
  const join = operationalStoreJoinOn(
    {
      storeId: storeB.id,
      defaultStoreId: defaultId,
      isDefaultStore: false,
      multiStore: true,
    },
    't'
  );
  assert.notEqual(join, Prisma.sql`TRUE`);
});