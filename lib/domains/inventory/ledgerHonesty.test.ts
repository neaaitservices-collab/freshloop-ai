import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  excludeVolumetricScrapNotes,
  isVolumetricScrapLedgerRow,
  isVolumetricScrapNotes,
} from '@/lib/domains/inventory/volumetricScrapLedger';
import { VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import {
  computeWastePct,
  MIN_GROSS_SALES_FOR_WASTE_RATIO,
  officialWastePctLabel,
} from '@/lib/domains/stats/wasteKpi';
import { supplierNameKey } from '@/lib/domains/suppliers/vendorAnalytics';

function statExists(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

test('the legacy catalog files are gone', () => {
  const root = process.cwd();
  assert.equal(statExists(path.join(root, 'lib/legacy/mockData.ts')), false);
  assert.equal(statExists(path.join(root, 'lib/legacy/db.ts')), false);
});

test('retired /api/inventory route is removed', () => {
  const root = process.cwd();
  assert.equal(statExists(path.join(root, 'app/api/inventory/route.ts')), false);
});

test('the AI recipe fusion route and store are removed', () => {
  const root = process.cwd();
  assert.equal(statExists(path.join(root, 'app/api/recipe-fusion/route.ts')), false);
  assert.equal(statExists(path.join(root, 'lib/domains/kitchen/recipeFusionStore.ts')), false);
  assert.equal(statExists(path.join(root, 'components/features/recipes/RecipeFusionCard.tsx')), false);
});

test('waste percent turns on at $100 sales and stays withheld at $99.99', () => {
  assert.equal(MIN_GROSS_SALES_FOR_WASTE_RATIO, 100);
  assert.equal(computeWastePct(50, 99.99), null);
  assert.equal(officialWastePctLabel(computeWastePct(50, 99.99)), '—');
  assert.equal(computeWastePct(50, 100), 50);
  assert.equal(computeWastePct(0, 100), 0);
  assert.equal(computeWastePct(0, 0), null);
});

test('spoilage treats scrap reference ids and scrap notes as not product waste', () => {
  assert.equal(
    isVolumetricScrapLedgerRow({ referenceId: `${VOLUMETRIC_SCRAP_REF_PREFIX}-9`, notes: null }),
    true
  );
  assert.equal(isVolumetricScrapLedgerRow({ referenceId: null, notes: 'cubeta 2' }), true);
  assert.equal(
    isVolumetricScrapLedgerRow({ referenceId: null, notes: 'Volumetric scrap from prep' }),
    true
  );
  assert.equal(
    isVolumetricScrapLedgerRow({ referenceId: null, notes: '{"kind":"SCRAP_VOLUMETRIC_BUCKET"}' }),
    true
  );
  assert.equal(
    isVolumetricScrapLedgerRow({ referenceId: 'WASTE-1', notes: 'moldy berries' }),
    false
  );
  assert.equal(isVolumetricScrapLedgerRow({ referenceId: null, notes: null }), false);
});

test('scrap note exclusion matches isVolumetricScrapNotes', () => {
  const where = excludeVolumetricScrapNotes();
  const blocked = where.OR?.[1];
  assert.ok(blocked && 'NOT' in blocked && blocked.NOT && typeof blocked.NOT === 'object');
  const nested = blocked.NOT as { OR?: unknown[] };
  const clauses = (nested.OR ?? []).flatMap((clause) => {
    if (!clause || typeof clause !== 'object' || !('notes' in clause)) return [];
    const notes = clause.notes;
    if (!notes || typeof notes !== 'object' || !('contains' in notes)) return [];
    const contains = notes.contains;
    if (typeof contains !== 'string') return [];
    const mode = 'mode' in notes && notes.mode === 'insensitive' ? 'insensitive' : 'default';
    return [{ contains, mode }];
  });
  assert.ok(clauses.length > 0);
  for (const clause of clauses) {
    const sample = clause.mode === 'insensitive' ? clause.contains.toUpperCase() : clause.contains;
    assert.equal(isVolumetricScrapNotes(sample), true, clause.contains);
  }
  const samples = [
    null,
    'moldy berries',
    'cubeta 2',
    'Volumetric scrap from prep',
    '{"kind":"SCRAP_VOLUMETRIC_BUCKET"}',
  ];
  for (const notes of samples) {
    const excluded =
      notes != null &&
      clauses.some((clause) =>
        clause.mode === 'insensitive'
          ? notes.toLowerCase().includes(clause.contains.toLowerCase())
          : notes.includes(clause.contains)
      );
    assert.equal(excluded, isVolumetricScrapNotes(notes), String(notes));
  }
  assert.equal(where.OR?.[0]?.notes, null);
});

test('supplier name matching trims and case-folds both sides', () => {
  assert.equal(supplierNameKey('  Lakelee '), supplierNameKey('lakelee'));
  assert.equal(supplierNameKey(null), '');
  assert.equal(supplierNameKey('  '), '');
});
