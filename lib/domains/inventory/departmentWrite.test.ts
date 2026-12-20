import assert from 'node:assert/strict';
import test from 'node:test';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  loadDepartmentWriteRefs,
  planDepartmentWrite,
  type DepartmentWriteRef,
} from '@/lib/domains/inventory/departmentWrite';

function ref(code: string, active = true): DepartmentWriteRef {
  return { id: `id-${code}`, code, name: code, active };
}

function mapRefs(entries: DepartmentWriteRef[]): Map<string, DepartmentWriteRef> {
  return new Map(entries.map((row) => [row.code, row]));
}

test('unified departments: planDepartmentWrite built-in uses enum and ref id', () => {
  const refs = mapRefs([ref('PRODUCE', true), ref('UNCATEGORIZED', true)]);
  refs.get('PRODUCE')!.id = DEPARTMENT_REF_IDS.PRODUCE;
  const plan = planDepartmentWrite('PRODUCE', refs);
  assert.equal(plan.department, 'PRODUCE');
  assert.equal(plan.departmentId, DEPARTMENT_REF_IDS.PRODUCE);
  assert.equal(plan.code, 'PRODUCE');
});

test('unified departments: planDepartmentWrite custom maps to UNCATEGORIZED + custom id', () => {
  const customId = 'c0000000-0000-4000-8000-000000000099';
  const refs = mapRefs([ref('FRESH_MEALS_AND_SALADS'), ref('UNCATEGORIZED')]);
  refs.get('FRESH_MEALS_AND_SALADS')!.id = customId;
  const plan = planDepartmentWrite('FRESH_MEALS_AND_SALADS', refs);
  assert.equal(plan.department, 'UNCATEGORIZED');
  assert.equal(plan.departmentId, customId);
  assert.equal(plan.code, 'FRESH_MEALS_AND_SALADS');
});

test('unified departments: planDepartmentWrite unknown code throws DEPARTMENT_INVALID', () => {
  const refs = mapRefs([ref('PRODUCE')]);
  assert.throws(
    () => planDepartmentWrite('NOPE', refs),
    (error: unknown) =>
      error instanceof InventoryLedgerError && error.code === 'DEPARTMENT_INVALID'
  );
});

test('unified departments: planDepartmentWrite inactive throws unless allowInactiveCode', () => {
  const refs = mapRefs([ref('DAIRY', false)]);
  assert.throws(() => planDepartmentWrite('DAIRY', refs));
  const plan = planDepartmentWrite('DAIRY', refs, { allowInactiveCode: 'DAIRY' });
  assert.equal(plan.code, 'DAIRY');
});

test('unified departments: planDepartmentWrite rejects malformed codes', () => {
  const refs = mapRefs([ref('PRODUCE')]);
  for (const bad of ['deli kitchen!', 'A'.repeat(33), '_X']) {
    assert.throws(() => planDepartmentWrite(bad, refs));
  }
});

test('unified departments: planDepartmentWrite normalises lowercase input', () => {
  const refs = mapRefs([ref('FRESH_MEALS')]);
  const plan = planDepartmentWrite('fresh_meals', refs);
  assert.equal(plan.code, 'FRESH_MEALS');
});