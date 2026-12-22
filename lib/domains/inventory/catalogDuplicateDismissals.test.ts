import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { catalogDuplicateScore } from '@/lib/domains/inventory/productMatching';
import { findDuplicateCatalogGroups } from '@/lib/domains/inventory/catalogMerge';
import {
  allDuplicatePairs,
  canonicalDuplicatePair,
  dismissDuplicateGroup,
  duplicatePairKey,
  loadDismissedDuplicatePairs,
} from '@/lib/domains/inventory/catalogDuplicateDismissals';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('canonicalDuplicatePair sorts ids and rejects invalid pairs', () => {
  assert.deepEqual(canonicalDuplicatePair('b', 'a'), ['a', 'b']);
  assert.equal(canonicalDuplicatePair('a', 'a'), null);
  assert.equal(canonicalDuplicatePair(' ', 'a'), null);
  assert.equal(duplicatePairKey('b', 'a'), duplicatePairKey('a', 'b'));
});

test('allDuplicatePairs returns unique canonical pairs', () => {
  assert.equal(allDuplicatePairs(['c', 'a', 'b', 'a']).length, 3);
});

test('dismissed pairs block union for supplier-code extraPairs (DEEP BLUE names score ~80, below 85)', () => {
  const deepBlueScore = catalogDuplicateScore('DEEP BLUE', 'DEEP BLUE WITH FLAX');
  assert.ok(deepBlueScore < 85);
  const blueId = 'blue-tortilla';
  const flaxId = 'flax-tortilla';
  const products = [
    { id: blueId, name: 'DEEP BLUE', department: 'PRODUCE', onHand: 0 },
    { id: flaxId, name: 'DEEP BLUE WITH FLAX', department: 'PRODUCE', onHand: 0 },
  ];
  const extraPairs: Array<[string, string]> = [[blueId, flaxId]];
  assert.equal(findDuplicateCatalogGroups(products, 85, extraPairs).length, 1);
  assert.equal(
    findDuplicateCatalogGroups(products, 85, extraPairs, [[flaxId, blueId]]).length,
    0
  );
});

test('dismissed pairs block high-scoring normalized name matches', () => {
  const products = [
    { id: 'a1', name: 'AVOCADO-MEX HASS 32', department: 'PRODUCE', onHand: 0 },
    { id: 'a2', name: 'Avocados Hass', department: 'PRODUCE', onHand: 5 },
  ];
  assert.equal(findDuplicateCatalogGroups(products, 85).length, 1);
  assert.equal(findDuplicateCatalogGroups(products, 85, [], [['a2', 'a1']]).length, 0);
});

test('dismissed pair blocks transitive merge: A and B never share a group when only C links to both', () => {
  const products = [
    { id: 'p1', name: 'SKU ONE', department: 'PRODUCE', onHand: 0 },
    { id: 'p2', name: 'SKU TWO', department: 'PRODUCE', onHand: 0 },
    { id: 'p3', name: 'SKU THREE', department: 'PRODUCE', onHand: 0 },
  ];
  const hubPairs: Array<[string, string]> = [
    ['p1', 'p3'],
    ['p2', 'p3'],
  ];
  assert.equal(findDuplicateCatalogGroups(products, 85, hubPairs).length, 1);
  assert.equal(findDuplicateCatalogGroups(products, 85, hubPairs, [['p1', 'p3']]).length, 1);
  const withAbDismissed = findDuplicateCatalogGroups(products, 85, hubPairs, [['p1', 'p2']]);
  assert.equal(withAbDismissed.length, 1);
  const hubGroupIds = new Set(withAbDismissed[0]!.members.map((m) => m.id));
  assert.ok(hubGroupIds.has('p3'));
  assert.equal(Number(hubGroupIds.has('p1')) + Number(hubGroupIds.has('p2')), 1);
  assert.ok(!(hubGroupIds.has('p1') && hubGroupIds.has('p2')));
  const allDismissed: Array<[string, string]> = [
    ['p1', 'p2'],
    ['p1', 'p3'],
    ['p2', 'p3'],
  ];
  assert.equal(findDuplicateCatalogGroups(products, 85, hubPairs, allDismissed).length, 0);
});

test('unrelated groups are unaffected by dismissals elsewhere', () => {
  const products = [
    { id: 'x1', name: 'ROMAINE 24', department: 'PRODUCE', onHand: 0 },
    { id: 'x2', name: 'Romaine Hearts', department: 'PRODUCE', onHand: 1 },
    { id: 'y1', name: 'Whole Milk', department: 'DAIRY', onHand: 2 },
    { id: 'y2', name: 'MILK 2%', department: 'DAIRY', onHand: 0 },
  ];
  const extraPairs: Array<[string, string]> = [
    ['x1', 'x2'],
    ['y1', 'y2'],
  ];
  const dismissed: Array<[string, string]> = [['x1', 'x2']];
  const groups = findDuplicateCatalogGroups(products, 85, extraPairs, dismissed);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.primaryId, 'y1');
});

test('dismissDuplicateGroup persists canonical pairs idempotently', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const ids = [`dismiss-a-${Date.now()}`, `dismiss-b-${Date.now()}`, `dismiss-c-${Date.now()}`];
  await dismissDuplicateGroup(ids, 'staff-x');
  const rows = await prisma.catalogDuplicateDismissal.findMany({
    where: { OR: ids.flatMap((id) => [{ productAId: id }, { productBId: id }]) },
  });
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.productAId < row.productBId);
  }
  const before = rows.length;
  await dismissDuplicateGroup(ids, 'staff-x');
  const after = await prisma.catalogDuplicateDismissal.count({
    where: { OR: ids.flatMap((id) => [{ productAId: id }, { productBId: id }]) },
  });
  assert.equal(after, before);
  const loaded = await loadDismissedDuplicatePairs();
  assert.ok(loaded.some(([a, b]) => a === ids[0] && b === ids[1]));
  t.after(async () => {
    await prisma.catalogDuplicateDismissal.deleteMany({
      where: { OR: ids.flatMap((id) => [{ productAId: id }, { productBId: id }]) },
    });
  });
});

test('dismiss route, panel, and migration include required guards', () => {
  const repoRoot = path.resolve(process.cwd());
  const dismissRoute = fs.readFileSync(
    path.join(repoRoot, 'app/api/admin/catalog/duplicates/dismiss/route.ts'),
    'utf8'
  );
  assert.match(dismissRoute, /actor\.role !== 'ADMIN'/);
  assert.match(dismissRoute, /invalidateDuplicateCatalogCache\(\)/);
  assert.match(dismissRoute, /assertMutationRateLimit/);
  const panel = fs.readFileSync(
    path.join(repoRoot, 'components/features/inventory/CatalogDuplicateMergePanel.tsx'),
    'utf8'
  );
  assert.match(panel, /Keep separate/);
  assert.match(panel, /\/api\/admin\/catalog\/duplicates\/dismiss/);
  assert.match(panel, /\/api\/admin\/catalog\/merge/);
  const migration = fs.readFileSync(
    path.join(repoRoot, 'prisma/migrations/20261222220000_catalog_duplicate_dismissals/migration.sql'),
    'utf8'
  );
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
});