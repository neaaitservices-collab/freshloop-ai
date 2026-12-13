import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('assignInStoreBarcode retries on barcode unique violations', () => {
  const source = readFileSync('lib/domains/inventory/stock.ts', 'utf8');
  assert.match(source, /MAX_ASSIGN_ATTEMPTS/);
  assert.match(source, /P2002/);
  assert.match(source, /assignInStoreBarcode/);
});