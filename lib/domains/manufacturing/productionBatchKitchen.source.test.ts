import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  'components/features/production/ProductionBatchKitchenSection.tsx',
  'utf8'
);

test('recent batches post and cancel a confirmed operation by id', () => {
  assert.match(source, /b\.status === 'confirmed'/);
  assert.match(source, /action: 'post', operation_id: batchId/);
  assert.match(source, /Post to ledger/);
  assert.match(source, /action: 'void', operation_id: batchId/);
  assert.match(source, /Could not post batch/);
  assert.match(source, /Could not cancel batch/);
  assert.match(source, /b\.status === 'posted'/);
  assert.match(source, /Could not void batch/);
  assert.match(source, /role="alert"/);
  assert.match(source, /disabled=\{busy\}/);
});
