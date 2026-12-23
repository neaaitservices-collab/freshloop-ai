import assert from 'node:assert/strict';
import test from 'node:test';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

test('storeIdForWrite never throws outside a request', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  const expected = await getDefaultStoreId(prisma);
  const got = await storeIdForWrite();
  if (expected) {
    assert.equal(got, expected);
  } else {
    assert.equal(got, null);
  }
});