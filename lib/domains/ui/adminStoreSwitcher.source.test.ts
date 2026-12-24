import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('AdminStoreSwitcher reloads the page after activating a store', () => {
  const src = readFileSync('components/features/admin/AdminStoreSwitcher.tsx', 'utf8');
  assert.match(src, /\/api\/admin\/stores\/active/);
  assert.match(src, /window\.location\.reload\(\)/);
  assert.equal(src.includes('router.refresh'), false);
  assert.equal(src.includes('useRouter'), false);
});