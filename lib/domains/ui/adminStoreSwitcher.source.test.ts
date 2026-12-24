import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('AdminStoreSwitcher calls active-store API and smooth switch via provider', () => {
  const switcher = readFileSync('components/features/admin/AdminStoreSwitcher.tsx', 'utf8');
  const provider = readFileSync('components/features/admin/AdminStoreSwitchProvider.tsx', 'utf8');

  assert.match(switcher, /\/api\/admin\/stores\/active/);
  assert.match(provider, /router\.refresh/);
  assert.match(provider, /useTransition/);
  assert.match(switcher, /useAdminStoreSwitch/);
  assert.match(switcher, /window\.location\.reload\(\)/);
  assert.doesNotMatch(
    switcher,
    /void switchStore\([^)]+\)[\s\S]{0,200}window\.location\.reload\(\)/
  );
});