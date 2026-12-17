import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  LABEL_SETTINGS_FIXTURE_STORE_SLUG,
  ensureLabelSettingsFixtureStore,
} from '@/lib/domains/labels/testStoreFixture';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

test('ensureLabelSettingsFixtureStore is safe under concurrent calls', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const results = await Promise.all(
    Array.from({ length: 5 }, () => ensureLabelSettingsFixtureStore())
  );

  const ids = new Set(results.map((row) => row.id));
  assert.equal(ids.size, 1);
  assert.equal(results[0]?.slug, LABEL_SETTINGS_FIXTURE_STORE_SLUG);

  const persisted = await prisma.store.findUnique({
    where: { slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG },
  });
  assert.ok(persisted);
  assert.equal(persisted.id, results[0]?.id);
});
