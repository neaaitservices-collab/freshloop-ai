import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { draftVisibleInOperationalStore } from '@/lib/domains/receiving/invoiceDraftStoreScope';
import { resolveOperationalStore as resolveScope } from '@/lib/domains/stores/operationalStoreScope';

test('draftVisibleInOperationalStore: default store includes NULL draft rows', () => {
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
  const defaultScope = resolveScope({
    role: 'ADMIN',
    staffStoreId: storeA.id,
    activeStoreId: storeA.id,
    knownStores: [storeA, storeB],
    defaultStoreId: storeA.id,
  });
  assert.equal(draftVisibleInOperationalStore(null, defaultScope), true);
  assert.equal(draftVisibleInOperationalStore(storeA.id, defaultScope), true);
  assert.equal(draftVisibleInOperationalStore(storeB.id, defaultScope), false);

  const storeBScope = resolveScope({
    role: 'STORE_MANAGER',
    staffStoreId: storeB.id,
    activeStoreId: storeB.id,
    knownStores: [storeA, storeB],
    defaultStoreId: storeA.id,
  });
  assert.equal(draftVisibleInOperationalStore(storeB.id, storeBScope), true);
  assert.equal(draftVisibleInOperationalStore(null, storeBScope), false);
});

test('new draft insert receives store_id from trigger', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const defaultStore = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!defaultStore || !staff) {
    t.skip('missing seed');
    return;
  }
  const row = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      payload: { probe: 's4-draft' },
      expiresAt: new Date(Date.now() + 60_000),
    },
    select: { storeId: true, id: true },
  });
  t.after(() => prisma.invoiceOcrDraft.delete({ where: { id: row.id } }).catch(() => undefined));
  assert.equal(row.storeId, defaultStore.id);
});