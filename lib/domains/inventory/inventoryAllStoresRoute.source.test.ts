import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('inventory all-stores route allows central inventory viewers only', () => {
  const route = readFileSync('app/api/inventory/all-stores/route.ts', 'utf8');
  assert.match(route, /requireAllStoresInventoryViewer/);
  assert.match(route, /NO_STORE_HEADERS/);
  assert.doesNotMatch(route, /getOperationalStoreForRequest/);
  assert.doesNotMatch(route, /requireAdminStaff/);
  assert.equal(route.includes('/api/admin'), false);
});
