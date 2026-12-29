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

test('PRODUCTION_STAFF can start a production batch and cannot post it', () => {
  assert.equal(canStartOrConfirmProductionBatch(productionStaff), true);
  assert.equal(canExecuteProductionBatch('PRODUCTION_STAFF', productionStaff), true);
  assert.equal(canExecuteProductionBatch('PRODUCTION_STAFF'), true);
  assert.equal(canPostProductionBatch('PRODUCTION_STAFF', productionStaff), false);
});

test('PRODUCTION_STAFF cancel and void rules stay unchanged', () => {
  assert.equal(canCancelUnpostedProductionBatch('PRODUCTION_STAFF', productionStaff), false);
  assert.equal(canCancelUnpostedProductionBatchSubject(productionStaff), false);
  assert.equal(canVoidPostedProductionBatch('PRODUCTION_STAFF', productionStaff), false);
  assert.equal(canVoidPostedProductionBatchSubject(productionStaff), false);
  assert.equal(canPostProductionBatch('PRODUCTION_STAFF', productionStaff), false);
});

test('manufacturing execute POST stays on the ledger post check', () => {
  const route = readFileSync('app/api/manufacturing/route.ts', 'utf8');
  const postAt = route.indexOf('export async function POST');
  assert.ok(postAt !== -1);
  const postBlock = route.slice(postAt);
  assert.match(postBlock, /canPostProductionBatch/);
  assert.doesNotMatch(postBlock, /canStartOrConfirmProductionBatch/);
  const batchRoute = readFileSync('app/api/manufacturing/batch/route.ts', 'utf8');
  assert.match(batchRoute, /canPostProductionBatch/);
  assert.match(batchRoute, /canCancelUnpostedProductionBatch/);
  assert.match(batchRoute, /canVoidPostedProductionBatch/);
  assert.match(batchRoute, /action === 'start'/);
});

test('production modal starts a batch for staff who cannot post', () => {
  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(modal, /canPostProductionBatch/);
  assert.match(modal, /\/api\/manufacturing\/batch/);
  assert.match(modal, /action: 'start'/);
  assert.match(modal, /action: 'confirm'/);
  assert.match(modal, /batch_output: batchOutputQty/);
  assert.match(modal, /ingredient_overrides: ingredientOverrides/);
  assert.match(modal, /Start batch/);
  assert.match(modal, /Execute batch/);
});
