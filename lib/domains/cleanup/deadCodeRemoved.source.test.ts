import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { describe, it } from 'node:test';

const ROOT = process.cwd();

function repoGrep(pattern: string): string {
  return execSync(
    `rg -l ${JSON.stringify(pattern)} --glob '!node_modules' --glob '!lib/domains/cleanup/deadCodeRemoved.source.test.ts'`,
    {
    cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  ).trim();
}

describe('dead code removal (source)', () => {
  it('removed catalog import UI and API are not referenced', () => {
    assert.throws(() => repoGrep('CatalogImportModal'));
    assert.throws(() => repoGrep('components/features/inventory/CatalogImportModal'));
    assert.throws(() => repoGrep('/api/inventory/import'));
    assert.throws(() => repoGrep('app/api/inventory/import'));
  });
});