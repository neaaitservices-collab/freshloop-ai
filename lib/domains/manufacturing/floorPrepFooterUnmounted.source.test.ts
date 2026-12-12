import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

test('Production dashboard no longer mounts Kitchen batches footer; core sections remain', () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.equal(dashboard.includes('<ProductionBatchKitchenSection'), false);
  assert.equal(
    existsSync('components/features/production/ProductionBatchKitchenSection.tsx'),
    true
  );
  assert.match(dashboard, /<ProductionFloorTransfersSection/);
  assert.match(dashboard, /<ProductionActiveBomPanel/);
  assert.match(dashboard, /<LazyRecipeProductionModal/);
});