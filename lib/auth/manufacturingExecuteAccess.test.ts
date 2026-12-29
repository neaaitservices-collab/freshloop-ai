import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canCancelUnpostedProductionBatchSubject,
  canStartOrConfirmProductionBatch,
  canVoidPostedProductionBatchSubject,
} from '@/lib/auth/productionBatchAccess';
import {
  canCancelUnpostedProductionBatch,
  canExecuteProductionBatch,
  canPostProductionBatch,
  canVoidPostedProductionBatch,
} from '@/lib/auth/staffCapabilities';

const productionStaff = { role: 'PRODUCTION_STAFF' as const, extraRoles: [] as const };

test('PRODUCTION_STAFF can start or execute a production batch', () => {
  assert.equal(canStartOrConfirmProductionBatch(productionStaff), true);
  assert.equal(canExecuteProductionBatch('PRODUCTION_STAFF', productionStaff), true);
  assert.equal(canExecuteProductionBatch('PRODUCTION_STAFF'), true);
});

test('PRODUCTION_STAFF cancel and void rules stay unchanged', () => {
  assert.equal(canCancelUnpostedProductionBatch('PRODUCTION_STAFF', productionStaff), false);
  assert.equal(canCancelUnpostedProductionBatchSubject(productionStaff), false);
  assert.equal(canVoidPostedProductionBatch('PRODUCTION_STAFF', productionStaff), false);
  assert.equal(canVoidPostedProductionBatchSubject(productionStaff), false);
  assert.equal(canPostProductionBatch('PRODUCTION_STAFF', productionStaff), false);
});

test('manufacturing execute POST uses the start/confirm check', () => {
  const route = readFileSync('app/api/manufacturing/route.ts', 'utf8');
  const postAt = route.indexOf('export async function POST');
  assert.ok(postAt !== -1);
  const postBlock = route.slice(postAt);
  assert.match(postBlock, /canStartOrConfirmProductionBatch/);
  assert.doesNotMatch(postBlock, /canPostProductionBatch/);
  const batchRoute = readFileSync('app/api/manufacturing/batch/route.ts', 'utf8');
  assert.match(batchRoute, /canPostProductionBatch/);
  assert.match(batchRoute, /canCancelUnpostedProductionBatch/);
  assert.match(batchRoute, /canVoidPostedProductionBatch/);
});
