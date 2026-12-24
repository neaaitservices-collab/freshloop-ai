import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('AdminViewTabs hides horizontal scrollbar and keeps a11y targets', () => {
  const src = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.match(src, /\[scrollbar-width:none\]/);
  assert.match(src, /\[&::-webkit-scrollbar\]:hidden/);
  assert.match(src, /min-h-11/);
  assert.match(src, /aria-label="Admin views"/);
});