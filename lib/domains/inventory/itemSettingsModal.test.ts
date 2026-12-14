import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('ItemSettingsModal renders flag-before inside FIFO and FEFO without PullDaysToggle', () => {
  const source = readFileSync('components/features/inventory/ItemSettingsModal.tsx', 'utf8');
  assert.equal(source.includes('PullDaysToggle'), false);
  assert.equal(source.includes('Pull window (days)'), false);
  assert.match(source, /Flag N days before/);
  assert.match(source, /before the freshness window ends/);
  assert.match(source, /before the expiry date/);
  assert.match(source, /api\/inventory\/lots/);
  assert.match(source, /departmentDefaultShelf/);
});