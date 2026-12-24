import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const cachePath = path.join(process.cwd(), 'lib/domains/serverDataCache.ts');

test('RSC stock and production loaders resolve operational store scope in multi-store mode', () => {
  const source = fs.readFileSync(cachePath, 'utf8');
  assert.match(source, /getOperationalStoreForRequest/);
  assert.match(source, /getOperationalStockLevels\(scope\)/);
  assert.match(source, /loadProductionBootstrapData\(\{\}, scope\.multiStore \? scope : undefined\)/);
});