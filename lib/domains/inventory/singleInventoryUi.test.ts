import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('floor All floor items section is open by default', () => {
  const source = readFileSync('components/features/inventory/FloorTransferPage.tsx', 'utf8');
  assert.match(source, /<details\s+open[^>]*>[\s\S]*All floor items/);
});

test('inventory catalog filters use catalogStockTotals', () => {
  const master = readFileSync('components/features/inventory/InventoryMasterDetail.tsx', 'utf8');
  const clerk = readFileSync('components/features/inventory/ClerkStockView.tsx', 'utf8');
  assert.match(master, /catalogStockTotals\(row\)\.total/);
  assert.match(clerk, /catalogStockTotals\(row\)\.total/);
});