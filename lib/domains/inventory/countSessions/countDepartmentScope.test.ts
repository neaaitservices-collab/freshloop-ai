import assert from 'node:assert/strict';
import test from 'node:test';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import {
  effectiveRequestDepartments,
  effectiveScopeDepartment,
  planCountRequestDepartmentsWrite,
  planCountScopeWrite,
  productDepartmentWhere,
  productMatchesDepartment,
} from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import type { DepartmentWriteRef } from '@/lib/domains/inventory/departmentWrite';

function ref(code: string): DepartmentWriteRef {
  return { id: DEPARTMENT_REF_IDS[code as keyof typeof DEPARTMENT_REF_IDS] ?? `id-${code}`, code, name: code, active: true };
}

function mapRefs(codes: string[]): Map<string, DepartmentWriteRef> {
  return new Map(codes.map((code) => [code, ref(code)]));
}

test('unified departments: effectiveScopeDepartment prefers scopeDepartmentCode', () => {
  assert.equal(
    effectiveScopeDepartment({ scopeDepartment: 'PRODUCE', scopeDepartmentCode: 'CUSTOM' }),
    'CUSTOM'
  );
});

test('unified departments: effectiveScopeDepartment falls back to enum', () => {
  assert.equal(effectiveScopeDepartment({ scopeDepartment: 'DAIRY', scopeDepartmentCode: null }), 'DAIRY');
});

test('unified departments: effectiveRequestDepartments uses departmentCodes when present', () => {
  assert.deepEqual(
    effectiveRequestDepartments({
      departmentCodes: ['A', 'B', 'A'],
      departments: ['B', 'C', 'UNCATEGORIZED'],
    }),
    ['A', 'B']
  );
});

test('unified departments: effectiveRequestDepartments custom-only excludes UNCATEGORIZED enum leak', () => {
  assert.deepEqual(
    effectiveRequestDepartments({
      departmentCodes: ['FRESH_MEALS'],
      departments: ['UNCATEGORIZED'],
    }),
    ['FRESH_MEALS']
  );
});

test('unified departments: planCountScopeWrite built-in dual-writes code', () => {
  const refs = mapRefs(['GROCERY', 'UNCATEGORIZED']);
  const plan = planCountScopeWrite('GROCERY', refs);
  assert.equal(plan.scopeDepartment, 'GROCERY');
  assert.equal(plan.scopeDepartmentCode, 'GROCERY');
});

test('unified departments: planCountScopeWrite custom uses UNCATEGORIZED enum never null scope', () => {
  const refs = mapRefs(['FRESH', 'UNCATEGORIZED']);
  const plan = planCountScopeWrite('FRESH', refs);
  assert.equal(plan.scopeDepartment, 'UNCATEGORIZED');
  assert.equal(plan.scopeDepartmentCode, 'FRESH');
});

test('unified departments: planCountRequestDepartmentsWrite mixed built-in and custom', () => {
  const refs = mapRefs(['PRODUCE', 'FRESH', 'UNCATEGORIZED']);
  const plan = planCountRequestDepartmentsWrite(['PRODUCE', 'FRESH', 'FRESH'], refs);
  assert.deepEqual(plan.departmentCodes, ['PRODUCE', 'FRESH']);
  assert.deepEqual(plan.departments, ['PRODUCE', 'UNCATEGORIZED']);
});

test('unified departments: productDepartmentWhere built-in vs custom vs unknown', () => {
  const refs = mapRefs(['DAIRY', 'CUSTOM']);
  const builtIn = productDepartmentWhere('DAIRY', refs);
  assert.ok(builtIn.OR);
  const custom = productDepartmentWhere('CUSTOM', refs);
  assert.deepEqual(custom, { departmentId: refs.get('CUSTOM')!.id });
  const unknown = productDepartmentWhere('NOPE', refs);
  assert.deepEqual(unknown, { id: { in: [] } });
});

test('unified departments: productMatchesDepartment departmentId wins', () => {
  const refs = mapRefs(['PRODUCE', 'CUSTOM']);
  const customId = refs.get('CUSTOM')!.id;
  assert.equal(
    productMatchesDepartment({ department: 'PRODUCE', departmentId: customId }, 'CUSTOM', refs),
    true
  );
  assert.equal(
    productMatchesDepartment({ department: 'PRODUCE', departmentId: null }, 'PRODUCE', refs),
    true
  );
});