import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

test('Production dashboard mounts list-only Recent batches after recipe catalog; core sections remain', () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  const catalogAt = dashboard.indexOf('<ProductionRecipeCatalogSection');
  const batchAt = dashboard.indexOf('<ProductionBatchKitchenSection');
  assert.ok(catalogAt !== -1 && batchAt !== -1 && catalogAt < batchAt);
  assert.match(dashboard, /<ProductionBatchKitchenSection[\s\S]*recentBatchesOnly/);
  assert.match(dashboard, /canReviewBatches/);
  assert.match(dashboard, /canPostProductionBatchSubject/);
  assert.match(dashboard, /canCancelUnpostedProductionBatchSubject/);
  assert.match(dashboard, /canVoidPostedProductionBatchSubject/);
  assert.equal(
    existsSync('components/features/production/ProductionBatchKitchenSection.tsx'),
    true
  );
  assert.match(dashboard, /<ProductionFloorTransfersSection/);
  assert.match(dashboard, /<ProductionActiveBomPanel/);
  assert.match(dashboard, /<LazyRecipeProductionModal/);
});