import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import {
  resolveStatsStoreScope,
  statsCountSessionSql,
  statsStoreSql,
  statsStoreWhere,
} from '@/lib/domains/stores/statsStoreScope';

const storeA = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'A', slug: 'a', timezone: 'America/Toronto', hasRetailFloor: true, canTransferOut: true, createdAt: new Date() };
const storeB = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'B', slug: 'b', timezone: 'America/Toronto', hasRetailFloor: true, canTransferOut: true, createdAt: new Date() };
const known = [storeA, storeB] as const;
const defaultId = storeA.id;

test('resolveStatsStoreScope: non-admin locked to staff store', () => {
  const scope = resolveStatsStoreScope({
    role: 'STORE_MANAGER',
    staffStoreId: storeB.id,
    cookieStoreId: 'all',
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.kind, 'store');
  if (scope.kind === 'store') assert.equal(scope.storeId, storeB.id);
});

test('resolveStatsStoreScope: non-admin null staff uses default', () => {
  const scope = resolveStatsStoreScope({
    role: 'STORE_MANAGER',
    staffStoreId: null,
    cookieStoreId: storeB.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.kind, 'store');
  if (scope.kind === 'store') assert.equal(scope.storeId, defaultId);
});

test('resolveStatsStoreScope: admin cookie all', () => {
  const scope = resolveStatsStoreScope({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    cookieStoreId: 'all',
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.deepEqual(scope, { kind: 'all' });
});

test('resolveStatsStoreScope: admin cookie store', () => {
  const scope = resolveStatsStoreScope({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    cookieStoreId: storeB.id,
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.kind, 'store');
  if (scope.kind === 'store') {
    assert.equal(scope.storeId, storeB.id);
    assert.equal(scope.isDefaultStore, false);
  }
});

test('resolveStatsStoreScope: admin invalid cookie falls back to staff', () => {
  const scope = resolveStatsStoreScope({
    role: 'ADMIN',
    staffStoreId: storeB.id,
    cookieStoreId: 'not-a-store',
    knownStores: known,
    defaultStoreId: defaultId,
  });
  assert.equal(scope.kind, 'store');
  if (scope.kind === 'store') assert.equal(scope.storeId, storeB.id);
});

test('resolveStatsStoreScope: one store → all', () => {
  const scope = resolveStatsStoreScope({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    cookieStoreId: storeA.id,
    knownStores: [storeA],
    defaultStoreId: defaultId,
  });
  assert.deepEqual(scope, { kind: 'all' });
});

test('resolveStatsStoreScope: no stores → all', () => {
  const scope = resolveStatsStoreScope({
    role: 'STORE_MANAGER',
    staffStoreId: null,
    cookieStoreId: null,
    knownStores: [],
    defaultStoreId: null,
  });
  assert.deepEqual(scope, { kind: 'all' });
});

test('statsStoreSql: all scope is empty', () => {
  assert.equal(statsStoreSql({ kind: 'all' }, 't'), Prisma.empty);
  assert.equal(statsStoreSql(undefined, 't'), Prisma.empty);
});

test('statsStoreWhere: default store includes NULL', () => {
  const where = statsStoreWhere({
    kind: 'store',
    storeId: storeA.id,
    isDefaultStore: true,
  });
  assert.deepEqual(where, {
    OR: [{ storeId: storeA.id }, { storeId: { equals: null } }],
  });
});

test('statsStoreWhere: other store excludes NULL', () => {
  const where = statsStoreWhere({
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  assert.deepEqual(where, { storeId: storeB.id });
});

test('statsCountSessionSql uses parameterized fragment', () => {
  const sql = statsCountSessionSql(
    { kind: 'store', storeId: storeB.id, isDefaultStore: false },
    'cs'
  );
  assert.notEqual(sql, Prisma.empty);
  const text = JSON.stringify(sql);
  assert.match(text, /store_id/);
  assert.doesNotMatch(text, /bbbbbbbb.*\+/);
});