import assert from 'node:assert/strict';
import test from 'node:test';
import { decideFreshNavigation } from '@/lib/auth/pageAccess';
import { canVisit, type RoleName } from '@/lib/utils/roles';

function assertVisit(role: RoleName, path: string, allowed: boolean) {
  assert.equal(canVisit(role, path), allowed, `${role} ${path}`);
}

test('FLOOR_STAFF may open physical count routes only', () => {
  const floor = 'FLOOR_STAFF';
  assertVisit(floor, '/inventory/counts', true);
  assertVisit(floor, '/inventory/counts/abc123', true);
  assertVisit(floor, '/inventory/counts?x=1', true);
  assertVisit(floor, '/inventory', false);
  assertVisit(floor, '/inventory/countsX', false);
  assertVisit(floor, '/inventory/counts-evil', false);
  assertVisit(floor, '/receive', false);
  assertVisit(floor, '/admin', false);
  assertVisit(floor, '/orders', false);
  assertVisit(floor, '/inventory/floor', true);
  assertVisit(floor, '/inventory/floor/scan', true);
});

test('floor navigation keeps inventory hub redirect but allows counts', () => {
  const floorUser = {
    id: 'floor-1',
    name: 'Floor',
    email: 'floor@freshloop.test',
    role: 'FLOOR_STAFF' as const,
    position: 'Floor',
    hourlyRate: null,
  };
  assert.deepEqual(decideFreshNavigation('/inventory', floorUser), {
    action: 'redirect',
    location: '/inventory/floor',
  });
  assert.deepEqual(decideFreshNavigation('/inventory/counts', floorUser), { action: 'allow' });
});

test('operational roles and managers may visit counts; deli chef cannot', () => {
  for (const role of ['RECEIVING_CLERK', 'ADMIN', 'STORE_MANAGER'] as const) {
    assertVisit(role, '/inventory/counts', true);
    assertVisit(role, '/inventory/counts/sess-1', true);
  }
  assertVisit('DELI_CHEF', '/inventory/counts', false);
  assertVisit('DELI_CHEF', '/inventory', false);
});