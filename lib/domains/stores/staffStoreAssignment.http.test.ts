import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachStaffStores,
  resolveStaffStoreForCreate,
} from '@/lib/domains/stores/staffStoreAssignment';
import type { StoreSummary } from '@/lib/domains/stores/activeStore';
import type { StaffUser } from '@/lib/utils/roles';

const storeA: StoreSummary = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  name: 'Store A',
  slug: 'a',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};
const storeB: StoreSummary = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  name: 'Store B',
  slug: 'b',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};

test('resolveStaffStoreForCreate: manager uses own store', () => {
  const id = resolveStaffStoreForCreate({
    actorRole: 'STORE_MANAGER',
    bodyStoreId: storeB.id,
    actorStaffStoreId: storeA.id,
    knownStores: [storeA, storeB],
    defaultStoreId: storeA.id,
  });
  assert.equal(id, storeA.id);
});

test('resolveStaffStoreForCreate: admin explicit store', () => {
  const id = resolveStaffStoreForCreate({
    actorRole: 'ADMIN',
    bodyStoreId: storeB.id,
    actorStaffStoreId: null,
    knownStores: [storeA, storeB],
    defaultStoreId: storeA.id,
  });
  assert.equal(id, storeB.id);
});

test('attachStaffStores: single store leaves payload unchanged', () => {
  const user: StaffUser = {
    id: 'u1',
    name: 'Pat',
    email: 'pat@test',
    position: 'Floor',
    role: 'FLOOR_STAFF',
  };
  const out = attachStaffStores([user], new Map([['u1', storeA.id]]), [storeA], false);
  assert.deepEqual(out[0], user);
});

test('attachStaffStores: multi-store adds store fields', () => {
  const user: StaffUser = {
    id: 'u1',
    name: 'Pat',
    email: 'pat@test',
    position: 'Floor',
    role: 'FLOOR_STAFF',
  };
  const out = attachStaffStores([user], new Map([['u1', storeB.id]]), [storeA, storeB], true);
  assert.equal(out[0]?.storeId, storeB.id);
  assert.equal(out[0]?.storeName, 'Store B');
});