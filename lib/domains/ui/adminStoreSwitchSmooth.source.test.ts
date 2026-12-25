import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(path, 'utf8');

test('smooth admin store switch: layout, provider, scoped content, shared switch', () => {
  const layout = read('app/admin/layout.tsx');
  const provider = read('components/features/admin/AdminStoreSwitchProvider.tsx');
  const switcher = read('components/features/admin/AdminStoreSwitcher.tsx');
  const storesPanel = read('components/features/admin/AllStoresStatsPanel.tsx');

  assert.match(layout, /AdminStoreSwitchProvider/);
  assert.match(layout, /AdminStoreSwitcher initial=\{initial\}/);
  assert.match(layout, /AdminStoreScopedContent/);
  assert.match(layout, /scopeKey=/);

  assert.match(provider, /router\.refresh/);
  assert.match(provider, /useTransition/);
  assert.match(provider, /key=\{scopeKey\}/);

  assert.match(storesPanel, /useAdminStoreSwitch/);
  assert.match(storesPanel, /adminStoreSwitch\.switchStore/);

  assert.match(switcher, /aria-busy/);
  assert.match(switcher, /Loader2/);
  assert.match(switcher, /activeUser\?\.role === 'ADMIN'/);
  assert.match(switcher, /relative mr-3 shrink-0 sm:mr-6/);
  assert.match(switcher, /left-0/);
  assert.match(switcher, /sm:right-0/);
  assert.match(switcher, /min-h-11/);
  assert.match(switcher, /stores\.length >= 2/);
  assert.match(switcher, /All stores/);
});