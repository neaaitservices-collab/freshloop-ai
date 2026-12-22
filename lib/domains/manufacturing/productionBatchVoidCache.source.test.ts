import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const lifecycle = fs.readFileSync(
  path.join(process.cwd(), 'lib/domains/manufacturing/productionBatchLifecycle.ts'),
  'utf8'
);

test('voidProductionBatch invalidates inventory caches after transaction', () => {
  assert.match(
    lifecycle,
    /import\s+\{\s*invalidateInventoryCaches\s*\}\s+from\s+'@\/lib\/domains\/inventory\/inventoryCache'/
  );
  assert.match(lifecycle, /export async function voidProductionBatch[\s\S]*\}\);\s*invalidateInventoryCaches\(\)/);
});