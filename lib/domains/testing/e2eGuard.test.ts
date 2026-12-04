import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertConfirmCommitE2eOnly,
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

test('E2E base URL guard blocks production and zeta vercel host', () => {
  process.env.FRESHLOOP_E2E = '1';
  assert.throws(() => assertE2eBaseUrlAllowed('https://app.freshloop.ai'), /blocked host/i);
  assert.throws(
    () => assertE2eBaseUrlAllowed('https://freshloop-ai-zeta.vercel.app'),
    /blocked host/i
  );
});

test('E2E base URL guard rejects unlisted vercel preview', () => {
  process.env.FRESHLOOP_E2E = '1';
  delete process.env.FRESHLOOP_E2E_ALLOW_HOSTS;
  assert.throws(
    () => assertE2eBaseUrlAllowed('https://freshloop-ai-git-feat-abc-neaa.vercel.app'),
    /FRESHLOOP_E2E_ALLOW_HOSTS/i
  );
});

test('E2E base URL guard allows localhost and FRESHLOOP_E2E_ALLOW_HOSTS', () => {
  process.env.FRESHLOOP_E2E = '1';
  assert.doesNotThrow(() => assertE2eBaseUrlAllowed('http://localhost:3000'));
  process.env.FRESHLOOP_E2E_ALLOW_HOSTS = 'preview.example.test, other.test';
  assert.doesNotThrow(() => assertE2eBaseUrlAllowed('https://preview.example.test/receive'));
});

test('assertConfirmCommitE2eOnly throws when FRESHLOOP_E2E is not set', () => {
  delete process.env.FRESHLOOP_E2E;
  assert.throws(() => assertConfirmCommitE2eOnly('browser'), E2eGuardError);
});