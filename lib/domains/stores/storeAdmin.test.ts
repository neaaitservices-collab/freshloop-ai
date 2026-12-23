import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertValidTimezone,
  createStore,
  slugFromStoreName,
  StoreAdminError,
  updateStore,
} from '@/lib/domains/stores/storeAdmin';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

test('slugFromStoreName lowercases and hyphenates', () => {
  assert.equal(slugFromStoreName('  Pilot #2  '), 'pilot-2');
});

test('assertValidTimezone rejects unknown zones', () => {
  assert.throws(() => assertValidTimezone('Not/A_Zone'), StoreAdminError);
  assert.doesNotThrow(() => assertValidTimezone('America/Toronto'));
});

test('createStore validates name and derives slug', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  const stamp = `store-admin-${Date.now()}`;
  const created = await createStore({ name: `Fresh ${stamp}` });
  t.after(async () => {
    await prisma.store.delete({ where: { id: created.id } }).catch(() => undefined);
  });
  assert.ok(created.slug.startsWith('fresh-'));
  assert.equal(created.hasRetailFloor, true);
  assert.equal(created.canTransferOut, false);
});

test('createStore rejects duplicate slug', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  const slug = `dup-${Date.now()}`;
  const first = await createStore({ name: 'Dup A', slug });
  t.after(async () => {
    await prisma.store.deleteMany({ where: { slug } });
  });
  await assert.rejects(() => createStore({ name: 'Dup B', slug }), StoreAdminError);
  assert.ok(first.id);
});

test('updateStore toggles only provided fields', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  const row = await createStore({
    name: 'Toggle Test',
    slug: `toggle-${Date.now()}`,
    canTransferOut: false,
  });
  t.after(async () => {
    await prisma.store.delete({ where: { id: row.id } }).catch(() => undefined);
  });
  const patched = await updateStore(row.id, { canTransferOut: true });
  assert.equal(patched.canTransferOut, true);
  assert.equal(patched.hasRetailFloor, true);
  assert.equal(patched.name, 'Toggle Test');
});