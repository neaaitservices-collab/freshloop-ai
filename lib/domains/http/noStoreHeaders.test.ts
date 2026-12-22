import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';

test('NO_STORE_HEADERS sets Cache-Control to no-store', () => {
  assert.equal(NO_STORE_HEADERS['Cache-Control'], 'no-store');
});

const repoRoot = process.cwd();

test('admin stats and settings GET responses use NO_STORE_HEADERS not max-age', () => {
  for (const rel of ['app/api/admin/stats/route.ts', 'app/api/admin/settings/route.ts']) {
    const source = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.equal(source.includes('max-age='), false, rel);
    assert.match(source, /NO_STORE_HEADERS/);
  }
});

test('refresh GET routes pass bypassCache true', () => {
  for (const rel of [
    'app/api/users/route.ts',
    'app/api/inventory/levels/route.ts',
    'app/api/orders/buy-list/route.ts',
    'app/api/recipes/route.ts',
    'app/api/manufacturing/route.ts',
    'app/api/production/bootstrap/route.ts',
  ]) {
    const source = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.match(source, /bypassCache:\s*true/);
  }
});

test('client label and catalog-search GETs use cache no-store', () => {
  const labelSettings = fs.readFileSync(
    path.join(repoRoot, 'components/features/admin/LabelSettingsPanel.tsx'),
    'utf8'
  );
  assert.match(labelSettings, /fetch\('\/api\/admin\/settings\/labels',\s*\{\s*cache:\s*'no-store'\s*\}\)/);

  const deliLabel = fs.readFileSync(
    path.join(repoRoot, 'components/features/recipes/DeliLabelModal.tsx'),
    'utf8'
  );
  assert.match(deliLabel, /fetch\('\/api\/admin\/settings\/labels',\s*\{\s*cache:\s*'no-store'\s*\}\)/);

  const itemSettings = fs.readFileSync(
    path.join(repoRoot, 'components/features/inventory/ItemSettingsModal.tsx'),
    'utf8'
  );
  assert.match(itemSettings, /catalog-search\?/);
  assert.match(itemSettings, /cache:\s*'no-store'/);
});