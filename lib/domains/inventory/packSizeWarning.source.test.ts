import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('ItemSettingsModal no longer warns that pack change leaves ledger unrescaled', () => {
  const source = readFileSync('components/features/inventory/ItemSettingsModal.tsx', 'utf8');
  assert.equal(source.includes('ledger is not rescaled'), false);
});