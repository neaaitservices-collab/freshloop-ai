import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AuthError, getSessionUser } from '@/lib/auth/session';
import type { StaffAuthRow } from '@/lib/auth/staffSnapshot';

function row(overrides: Partial<StaffAuthRow> = {}): StaffAuthRow {
  return {
    id: 'user-1',
    name: 'Alex Rivera',
    email: 'alex@freshloop.test',
    role: 'ADMIN',
    position: 'Owner',
    hourlyRate: 32,
    passwordHash: 'hashed-password',
    credentialVersion: 0,
    deactivatedAt: null,
    ...overrides,
  };
}

test('injected deps bypass the request cache and stay isolated per call', async () => {
  let reads = 0;
  const deps = {
    readSession: async () => {
      reads += 1;
      return { user: { id: 'user-1', credentialVersion: reads } };
    },
    loadStaff: async () => row({ name: reads === 1 ? 'First' : 'Second', credentialVersion: reads }),
  };

  const first = await getSessionUser(deps);
  const second = await getSessionUser(deps);
  assert.equal(reads, 2);
  assert.equal(first?.name, 'First');
  assert.equal(second?.name, 'Second');
  assert.notEqual(first, second);

  const emptyDeps = {
    readSession: async () => ({ user: { id: 'user-9', credentialVersion: 0 } }),
    loadStaff: async () => row({ id: 'user-9', name: 'Empty deps' }),
  };
  const viaEmpty = await getSessionUser(emptyDeps);
  assert.equal(viaEmpty?.id, 'user-9');
  assert.equal(viaEmpty?.name, 'Empty deps');
});

test('injected deps still throw AuthError on every call', async () => {
  let reads = 0;
  let loads = 0;
  const deps = {
    readSession: async () => {
      reads += 1;
      return { user: { id: 'user-1', credentialVersion: 0 }, staffLookupFailed: true };
    },
    loadStaff: async () => {
      loads += 1;
      return row();
    },
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await assert.rejects(
      () => getSessionUser(deps),
      (error: unknown) => {
        assert.ok(error instanceof AuthError);
        assert.equal(error.status, 401);
        assert.match(error.message, /could not be verified/);
        return true;
      }
    );
  }
  assert.equal(reads, 2);
  assert.equal(loads, 0);
});

test('default getSessionUser memoizes one auth and staff read per server request', () => {
  const source = readFileSync(path.join(process.cwd(), 'lib/auth/session.ts'), 'utf8');
  assert.match(source, /import \{ cache \} from 'react'/);
  assert.match(source, /cache\(async \(\) => loadSessionUser\(\)\)/);
  assert.match(source, /if \(!deps\) return getCachedSessionUser\(\)/);

  const probe = path.join(process.cwd(), 'lib/auth/sessionCacheProbe.mjs');
  const result = spawnSync(
    process.execPath,
    [
      '--conditions=react-server',
      '--import',
      'tsx',
      '--import',
      './lib/testing/register-server-only.mjs',
      probe,
    ],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000 }
  );
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  const report = JSON.parse(result.stdout) as {
    withinRequest: { auth: number; staff: number; sameUser: boolean };
    secondRequest: { auth: number; staff: number };
    withDeps: {
      auth: number;
      staff: number;
      reads: number;
      names: Array<string | null>;
      distinctFromCached: boolean;
    };
    lookupFailed: { auth: number; staff: number; failures: number };
    versionMismatch: { auth: number; staff: number; bothNull: boolean };
    outsideRequest: { auth: number; staff: number; distinct: boolean };
  };

  assert.deepEqual(report.withinRequest, { auth: 1, staff: 1, sameUser: true });
  assert.deepEqual(report.secondRequest, { auth: 1, staff: 1 });
  assert.equal(report.withDeps.auth, 0);
  assert.equal(report.withDeps.staff, 0);
  assert.equal(report.withDeps.reads, 2);
  assert.deepEqual(report.withDeps.names, ['Read 1', 'Read 2']);
  assert.equal(report.withDeps.distinctFromCached, true);
  assert.deepEqual(report.lookupFailed, { auth: 1, staff: 0, failures: 2 });
  assert.deepEqual(report.versionMismatch, { auth: 1, staff: 1, bothNull: true });
  assert.deepEqual(report.outsideRequest, { auth: 2, staff: 2, distinct: true });
});
