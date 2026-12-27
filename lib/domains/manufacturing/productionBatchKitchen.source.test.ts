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

test('recent batch post, cancel, and void use production capability helpers', () => {
  assert.match(source, /canPostProductionBatchSubject/);
  assert.match(source, /canCancelUnpostedProductionBatchSubject/);
  assert.match(source, /canVoidPostedProductionBatchSubject/);
  assert.match(source, /action === 'post' && !canPostBatch/);
  assert.match(source, /b\.status === 'posted' && canVoidPosted/);
});

test('recent batch actions do not require canExecuteBom; list-only mode hides wizard', () => {
  assert.doesNotMatch(source, /if \(!canExecuteBom \|\| batchActionLock\.current\) return/);
  assert.match(source, /if \(batchActionLock\.current\) return/);
  assert.match(source, /if \(!canActOnRecentBatches\) return/);
  assert.match(source, /recentBatchesOnly/);
  assert.match(source, /phase === 'idle' && selectedRecipeId && canExecuteBom/);
  assert.match(source, /phase === 'draft' && canExecuteBom/);
});

test('wizard post to ledger holds the batch action lock', () => {
  const handlePost = source.slice(
    source.indexOf('const handlePost'),
    source.indexOf('const runBatchAction')
  );
  assert.match(handlePost, /batchActionLock\.current/);
  const confirmedAt = source.indexOf("phase === 'confirmed'");
  const wizardPost = source.slice(confirmedAt, source.indexOf('Post to ledger', confirmedAt));
  assert.match(wizardPost, /onClick=\{\(\) => void handlePost\(\)\}/);
  assert.match(wizardPost, /disabled=\{busy\}/);
  assert.doesNotMatch(wizardPost, /batchActionLock\.current/);
});
