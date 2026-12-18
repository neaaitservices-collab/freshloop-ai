import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEPARTMENT_REF_IDS,
  DEPARTMENT_REF_SEED,
} from '@/lib/domains/catalog/departmentRef';
import { CATALOG_DEPARTMENTS, DEPARTMENT_LABELS } from '@/lib/domains/inventory/inventoryCatalog';

const UNCATEGORIZED_ID = 'd1000000-0000-4000-8000-000000000008';

test('UNCATEGORIZED is the last catalogue department with stable ref id', () => {
  assert.equal(DEPARTMENT_REF_IDS.UNCATEGORIZED, UNCATEGORIZED_ID);
  assert.equal(DEPARTMENT_LABELS.UNCATEGORIZED, 'Uncategorized');
  assert.equal(CATALOG_DEPARTMENTS.length, 8);
  assert.equal(CATALOG_DEPARTMENTS.at(-1), 'UNCATEGORIZED');
});

test('DEPARTMENT_REF_SEED includes Uncategorized at sort order 80', () => {
  const row = DEPARTMENT_REF_SEED.find((entry) => entry.code === 'UNCATEGORIZED');
  assert.ok(row);
  assert.equal(row?.id, UNCATEGORIZED_ID);
  assert.equal(row?.name, 'Uncategorized');
  assert.equal(row?.sortOrder, 80);
});

test('migration, backfill script, and schema enum include UNCATEGORIZED', () => {
  const migration = fs.readFileSync(
    path.join(process.cwd(), 'prisma/migrations/20261218180000_department_uncategorized/migration.sql'),
    'utf8'
  );
  const script = fs.readFileSync(path.join(process.cwd(), 'scripts/backfill-department-refs.sql'), 'utf8');
  const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
  assert.match(migration, /ADD VALUE IF NOT EXISTS 'UNCATEGORIZED'/);
  assert.match(
    migration,
    /'d1000000-0000-4000-8000-000000000008', 'UNCATEGORIZED', 'Uncategorized', true, 80/
  );
  assert.match(migration, /ON CONFLICT \("code"\) DO NOTHING/);
  assert.match(
    script,
    /'d1000000-0000-4000-8000-000000000008', 'UNCATEGORIZED', 'Uncategorized', true, 80/
  );
  assert.match(schema, /enum Department[\s\S]*UNCATEGORIZED/);
});