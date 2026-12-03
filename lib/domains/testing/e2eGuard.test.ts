import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertE2eBaseUrlAllowed,
  assertE2eDatabaseAllowed,
  E2eGuardError,
} from '@/lib/domains/testing/e2eGuard';

const env = { ...process.env };

test.afterEach(() => {
  process.env = { ...env };
});

test('E2E guards refuse without FRESHLOOP_E2E=1', () => {
  delete process.env.FRESHLOOP_E2E;
  assert.throws(() => assertE2eDatabaseAllowed('postgresql://u:p@localhost:5432/freshloop_test'), E2eGuardError);
});

test('E2E database guard allows localhost test db', () => {
  process.env.FRESHLOOP_E2E = '1';
  assert.doesNotThrow(() =>
    assertE2eDatabaseAllowed('postgresql://u:p@localhost:5432/freshloop_ci_test')
  );
});

test('E2E base URL guard blocks production marketing host', () => {
  process.env.FRESHLOOP_E2E = '1';
  assert.throws(
    () => assertE2eBaseUrlAllowed('https://app.freshloop.ai'),
    /production host/i
  );
});

test('E2E base URL guard allows vercel preview', () => {
  process.env.FRESHLOOP_E2E = '1';
  assert.doesNotThrow(() =>
    assertE2eBaseUrlAllowed('https://freshloop-ai-git-feat-abc-neaa.vercel.app')
  );
});