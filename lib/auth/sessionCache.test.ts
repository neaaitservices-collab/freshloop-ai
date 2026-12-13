import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getSessionUser } from '@/lib/auth/session';
import { type StaffAuthRow } from '@/lib/auth/staffSnapshot';

function row(): StaffAuthRow {
  return {
    id: 'user-1',
    name: 'Alex',
    email: 'alex@freshloop.test',
    role: 'ADMIN',
    position: 'Owner',
    hourlyRate: 32,
    passwordHash: 'hashed-password',
    credentialVersion: 0,
    deactivatedAt: null,
  };
}

test('getSessionUser bypasses React cache when deps is passed', async () => {
  let reads = 0;
  let loads = 0;
  const deps = {
    readSession: async () => {
      reads += 1;
      return { user: { id: 'user-1', credentialVersion: 0 } };
    },
    loadStaff: async () => {
      loads += 1;
      return row();
    },
  };
  await getSessionUser(deps);
  await getSessionUser(deps);
  assert.equal(reads, 2);
  assert.equal(loads, 2);
});

test('getSessionUser default path is wrapped in React cache()', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'lib/auth/session.ts'), 'utf8');
  assert.match(src, /import \{ cache \} from 'react'/);
  assert.match(src, /const getCachedSessionUser = cache/);
  assert.match(src, /if \(deps !== undefined\)/);
  assert.match(src, /return getCachedSessionUser\(\)/);
});

test('getSessionUser(undefined) uses the cached path like a no-arg call', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'lib/auth/session.ts'), 'utf8');
  assert.doesNotMatch(src, /if \(deps\)/);
  assert.match(src, /deps !== undefined/);
});