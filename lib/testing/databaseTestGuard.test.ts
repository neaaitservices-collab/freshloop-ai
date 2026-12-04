import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canRunDbIntegrationTests,
  catalogMergeIntegrationSkip,
  isFreshloopCiTestDatabase,
  isSafeTestDatabaseUrl,
} from '@/lib/testing/databaseTestGuard';

const ci = 'postgresql://ci:ci@127.0.0.1:5432/freshloop_ci?schema=public';
const localTest = 'postgresql://postgres:p@localhost:5432/freshloop_test';
const supabase = 'postgresql://u:p@db.supabase.co:6543/postgres?pgbouncer=true';

test('isSafeTestDatabaseUrl allows loopback test databases', () => {
  assert.equal(isSafeTestDatabaseUrl(localTest), true);
  assert.equal(isSafeTestDatabaseUrl(ci), true);
  assert.equal(isSafeTestDatabaseUrl('postgresql://u:p@127.0.0.1:5432/scratch_pad'), true);
});

test('isSafeTestDatabaseUrl rejects remote or non-test database names', () => {
  assert.equal(isSafeTestDatabaseUrl(supabase), false);
  assert.equal(isSafeTestDatabaseUrl('postgresql://u:p@127.0.0.1:5432/freshloop'), false);
  assert.equal(isSafeTestDatabaseUrl(undefined), true);
});

test('isFreshloopCiTestDatabase is CI-only', () => {
  assert.equal(isFreshloopCiTestDatabase(ci, undefined), true);
  assert.equal(isFreshloopCiTestDatabase(ci, '0'), false);
  assert.equal(isFreshloopCiTestDatabase(supabase, undefined), false);
  assert.equal(isFreshloopCiTestDatabase(localTest, undefined), false);
  assert.equal(isFreshloopCiTestDatabase('postgresql://u:p@127.0.0.1:5432/freshloop_ci_backup', undefined), false);
});

test('canRunDbIntegrationTests honors FRESHLOOP_DB_TESTS', () => {
  assert.equal(canRunDbIntegrationTests(localTest, undefined), true);
  assert.equal(canRunDbIntegrationTests(localTest, '0'), false);
  assert.equal(canRunDbIntegrationTests('', undefined), false);
});

test('catalogMergeIntegrationSkip never skips in CI', () => {
  const prev = process.env.CI;
  process.env.CI = 'true';
  try {
    assert.equal(catalogMergeIntegrationSkip(), false);
  } finally {
    if (prev === undefined) delete process.env.CI;
    else process.env.CI = prev;
  }
});