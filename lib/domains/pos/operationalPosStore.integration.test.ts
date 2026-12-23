import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';

test('posStoreIdForAdminRequest matches callerStoreId with one store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  if ((await prisma.store.count()) !== 1) {
    t.skip('requires single-store CI baseline');
    return;
  }
  assert.equal(await posStoreIdForAdminRequest(), await callerStoreId(prisma));
});