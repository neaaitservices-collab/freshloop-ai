import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('floor view uses one retail floor list with short-dated chip', () => {
  const source = readFileSync('components/features/inventory/FloorTransferPage.tsx', 'utf8');
  assert.equal(source.includes('Short-Dated Action Queue'), false);
  assert.equal(source.includes('All floor items'), false);
  assert.equal(source.includes('excludePriority'), false);
  const panelTags = source.match(/<RetailFloorTransferPanel/g) ?? [];
  assert.equal(panelTags.length, 1);
  assert.match(source, /showShortDatedChip/);
  assert.match(source, /<ProductionOutputTransferPanel[\s\S]*collapsible/);
});

test('inventory catalog filters use catalogStockTotals', () => {
  const master = readFileSync('components/features/inventory/InventoryMasterDetail.tsx', 'utf8');
  const clerk = readFileSync('components/features/inventory/ClerkStockView.tsx', 'utf8');
  assert.match(master, /catalogStockTotals\(row\)\.total/);
  assert.match(clerk, /catalogStockTotals\(row\)\.total/);
});