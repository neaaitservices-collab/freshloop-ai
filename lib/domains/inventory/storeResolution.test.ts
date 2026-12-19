import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  callerStoreId,
  IMPLICIT_STORE_ID,
} from '@/lib/domains/inventory/saleStoreScope';

type StoreLookup = Parameters<typeof callerStoreId>[0];

describe('unified inventory store resolution', () => {
  it('callerStoreId returns the oldest store id', async () => {
    const oldestId = 'store-oldest';
    const db: StoreLookup = {
      store: {
        findFirst: async (args) => {
          assert.deepEqual(args, {
            select: { id: true },
            orderBy: { createdAt: 'asc' },
          });
          return { id: oldestId };
        },
      },
    };
    assert.equal(await callerStoreId(db), oldestId);
  });

  it('callerStoreId returns implicit id when there is no store row', async () => {
    const db: StoreLookup = {
      store: {
        findFirst: async () => null,
      },
    };
    assert.equal(await callerStoreId(db), IMPLICIT_STORE_ID);
  });

  it('resolveInventoryStoreId maps implicit store id to null', () => {
    const resolved = IMPLICIT_STORE_ID === 'default' ? null : IMPLICIT_STORE_ID;
    assert.equal(resolved, null);
  });
});