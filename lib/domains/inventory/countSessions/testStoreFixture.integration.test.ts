import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  COUNT_SESSIONS_FIXTURE_STORE_SLUG,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

test('ensureCountSessionsFixtureStore is safe under concurrent calls', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const results = await Promise.all(
    Array.from({ length: 5 }, () => ensureCountSessionsFixtureStore())
  );

  const ids = new Set(results.map((row) => row.id));
  assert.equal(ids.size, 1);
  assert.equal(results[0]?.slug, COUNT_SESSIONS_FIXTURE_STORE_SLUG);
  assert.equal(results[0]?.createdAt.getTime(), 0);

  const persisted = await prisma.store.findUnique({
    where: { slug: COUNT_SESSIONS_FIXTURE_STORE_SLUG },
  });
  assert.ok(persisted);
  assert.equal(persisted.id, results[0]?.id);
  assert.equal(persisted.createdAt.getTime(), 0);
});

test(
  'parallel ensureCountSessionsFixtureStore calls resolve to the same store id',
  { skip: !hasCiDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const results = await Promise.all(
      Array.from({ length: 8 }, () => ensureCountSessionsFixtureStore())
    );

    const ids = new Set(results.map((row) => row.id));
    assert.equal(ids.size, 1);
    for (const row of results) {
      assert.equal(row.slug, COUNT_SESSIONS_FIXTURE_STORE_SLUG);
      assert.equal(row.createdAt.getTime(), 0);
    }
  }
);
