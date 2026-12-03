import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('catalog merge moves stock through ledger transfer helpers', () => {
  const merge = readFileSync('lib/domains/inventory/catalogMerge.ts', 'utf8');
  const ledger = readFileSync('lib/domains/inventory/ledger.ts', 'utf8');
  assert.match(merge, /transferOnHandForCatalogMerge/);
  assert.match(merge, /relinkMergedCatalogProductMetadata/);
  assert.match(ledger, /export async function transferOnHandForCatalogMerge/);
  assert.match(ledger, /export async function relinkMergedCatalogProductMetadata/);
  assert.equal(merge.includes('inventoryTransaction.create'), false);
});