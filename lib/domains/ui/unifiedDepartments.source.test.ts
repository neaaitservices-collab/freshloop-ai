import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('unified departments: migration.sql is additive and sorts after 20261220100000', () => {
  const sql = readFileSync(
    'prisma/migrations/20261220200000_count_department_codes/migration.sql',
    'utf8'
  );
  assert.equal(sql.includes('DROP'), false);
  assert.equal(sql.includes('ALTER TYPE'), false);
  assert.equal(sql.includes('RENAME'), false);
  assert.equal(sql.includes('DELETE'), false);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS/);
  assert.match(sql, /UPDATE/);
});

test('unified departments: count UI drops hardcoded department labels', () => {
  const files = [
    'lib/domains/inventory/countSessions/countDepartmentChoices.ts',
    'components/features/inventory/RequestFiscalCountModal.tsx',
    'app/inventory/counts/page.tsx',
    'components/features/inventory/CountBanner.tsx',
    'components/features/inventory/CountSessionWorkspace.tsx',
  ];
  for (const path of files) {
    const src = readFileSync(path, 'utf8');
    assert.equal(src.includes('Deli / Kitchen'), false);
    assert.equal(src.includes('COUNT_DEPARTMENT_OPTIONS'), false);
    assert.equal(src.includes('DEFAULT_COUNT_DEPARTMENT'), false);
    assert.equal(/\bfunction departmentLabel\b/.test(src), false);
  }
});

test('unified departments: DepartmentBadge uses live names without PRODUCE fallback', () => {
  const src = readFileSync('components/ui/DepartmentBadge.tsx', 'utf8');
  assert.equal(src.includes('|| configs.PRODUCE'), false);
  assert.match(src, /useDepartmentNames/);
});

test('unified departments: admin invalidates department options cache', () => {
  const table = readFileSync('components/features/admin/DepartmentAdminTable.tsx', 'utf8');
  const add = readFileSync('components/features/admin/DepartmentAddModal.tsx', 'utf8');
  const hook = readFileSync('hooks/use-department-options.ts', 'utf8');
  assert.match(table, /invalidateDepartmentOptions/);
  assert.match(add, /invalidateDepartmentOptions/);
  assert.match(hook, /export function invalidateDepartmentOptions/);
});

test('unified departments: executeBatch preserves existing departmentId', () => {
  const src = readFileSync('lib/domains/manufacturing/executeBatch.ts', 'utf8');
  assert.match(src, /outputProduct\.departmentId/);
  assert.match(src, /departmentIdColumns/);
});

test('unified departments: recipe and POS pickers use live department options', () => {
  const recipe = readFileSync('components/features/recipes/ManualRecipeCreatorModal.tsx', 'utf8');
  const pos = readFileSync('components/features/admin/PosCatalogBulkImportActions.tsx', 'utf8');
  const scan = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(recipe, /isBuiltInDepartmentCode/);
  assert.equal(pos.includes('CATALOG_DEPARTMENTS'), false);
  assert.equal(scan.includes('RECEIVING_DEPARTMENTS'), false);
});