import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILT_IN_DEPARTMENT_CODES,
  isBuiltInDepartmentCode,
} from '@/lib/domains/catalog/departmentDeleteRules';

test('built-in department codes match enum catalogue departments', () => {
  assert.equal(BUILT_IN_DEPARTMENT_CODES.length, 8);
  assert.deepEqual([...BUILT_IN_DEPARTMENT_CODES].sort(), [
    'BAKERY',
    'BEER_ALCOHOL',
    'DAIRY',
    'DELI_KITCHEN',
    'GROCERY',
    'PANTRY',
    'PRODUCE',
    'UNCATEGORIZED',
  ]);
  assert.equal(isBuiltInDepartmentCode('UNCATEGORIZED'), true);
  assert.equal(isBuiltInDepartmentCode('FLORAL'), false);
});