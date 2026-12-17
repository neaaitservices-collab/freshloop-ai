import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSaveLabelFormat,
  canStartCountSession,
  canViewPosConnection,
} from '@/lib/domains/auth/roleVisibility';

test('canStartCountSession matches manager roles for POST /api/count-sessions', () => {
  assert.equal(canStartCountSession('ADMIN'), true);
  assert.equal(canStartCountSession('STORE_MANAGER'), true);
  assert.equal(canStartCountSession('RECEIVING_CLERK'), false);
  assert.equal(canStartCountSession('FLOOR_STAFF'), false);
});

test('canViewPosConnection matches admin for GET /api/admin/pos/status', () => {
  assert.equal(canViewPosConnection('ADMIN'), true);
  assert.equal(canViewPosConnection('STORE_MANAGER'), false);
  assert.equal(canViewPosConnection('RECEIVING_CLERK'), false);
  assert.equal(canViewPosConnection('FLOOR_STAFF'), false);
});

test('canSaveLabelFormat matches admin for PATCH /api/admin/settings/labels', () => {
  assert.equal(canSaveLabelFormat('ADMIN'), true);
  assert.equal(canSaveLabelFormat('STORE_MANAGER'), false);
  assert.equal(canSaveLabelFormat('RECEIVING_CLERK'), false);
  assert.equal(canSaveLabelFormat('FLOOR_STAFF'), false);
});
