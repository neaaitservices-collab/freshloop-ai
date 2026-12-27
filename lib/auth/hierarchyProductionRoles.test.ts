import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canCancelUnpostedProductionBatch,
  canEditProductionBom,
  canExecuteProductionBatch,
  canPostProductionBatch,
  canVoidPostedProductionBatch,
} from '@/lib/auth/staffCapabilities';
import { canEditSharedCatalog } from '@/lib/auth/sharedCatalogAccess';
import { roleAtOrAbove } from '@/lib/utils/roles';
import {
  assertMayApproveCountSession,
  CountApprovalForbiddenError,
} from '@/lib/domains/inventory/countSessions/countSessionApprovePolicy';

test('role rank: inventory manager above store manager', () => {
  assert.equal(roleAtOrAbove('STORE_MANAGER', 'INVENTORY_MANAGER'), true);
  assert.equal(roleAtOrAbove('INVENTORY_MANAGER', 'STORE_MANAGER'), false);
  assert.equal(roleAtOrAbove('INVENTORY_MANAGER', 'ADMIN'), true);
});

test('shared catalog and BOM edits', () => {
  assert.equal(canEditSharedCatalog('ADMIN'), true);
  assert.equal(canEditSharedCatalog('INVENTORY_MANAGER'), true);
  assert.equal(canEditSharedCatalog('STORE_MANAGER'), false);
  assert.equal(canEditProductionBom('STORE_MANAGER'), false);
  assert.equal(canEditProductionBom('INVENTORY_MANAGER'), false);
});

test('production batch capabilities by role', () => {
  assert.equal(canExecuteProductionBatch('PRODUCTION_STAFF'), true);
  assert.equal(canPostProductionBatch('PRODUCTION_STAFF'), false);
  assert.equal(canPostProductionBatch('DELI_CHEF'), true);
  assert.equal(canCancelUnpostedProductionBatch('DELI_CHEF'), true);
  assert.equal(canCancelUnpostedProductionBatch('PRODUCTION_STAFF'), false);
  assert.equal(canVoidPostedProductionBatch('DELI_CHEF'), false);
  assert.equal(canVoidPostedProductionBatch('INVENTORY_MANAGER'), false);
});

test('count approval blocks submitter and counters unless admin', () => {
  assert.throws(
    () =>
      assertMayApproveCountSession({
        actorId: 'a',
        actorRole: 'STORE_MANAGER',
        submittedBy: 'a',
        counterIds: [],
      }),
    (error: unknown) => error instanceof CountApprovalForbiddenError
  );
  assert.throws(
    () =>
      assertMayApproveCountSession({
        actorId: 'a',
        actorRole: 'INVENTORY_MANAGER',
        submittedBy: 'b',
        counterIds: ['a'],
      }),
    (error: unknown) => error instanceof CountApprovalForbiddenError
  );
  assert.doesNotThrow(() =>
    assertMayApproveCountSession({
      actorId: 'a',
      actorRole: 'ADMIN',
      submittedBy: 'a',
      counterIds: ['a'],
    })
  );
});