import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDepartmentList,
  namesMapFromRefs,
  resolveDepartmentName,
} from '@/lib/domains/catalog/departmentLabels';

test('unified departments: resolveDepartmentName prefers live name over seed', () => {
  const names = new Map([['DELI_KITCHEN', 'Deli / Production Renamed']]);
  assert.equal(resolveDepartmentName('DELI_KITCHEN', names), 'Deli / Production Renamed');
});

test('unified departments: resolveDepartmentName uses built-in seed when no live map', () => {
  assert.equal(resolveDepartmentName('DELI_KITCHEN'), 'Deli / Production');
});

test('unified departments: unknown code is title case not raw enum', () => {
  assert.equal(resolveDepartmentName('FRESH_MEALS_AND_SALADS'), 'Fresh Meals And Salads');
  assert.notEqual(resolveDepartmentName('DELI_KITCHEN'), 'DELI_KITCHEN');
});

test('unified departments: namesMapFromRefs', () => {
  const map = namesMapFromRefs([{ code: 'A', name: 'Alpha' }]);
  assert.equal(map.get('A'), 'Alpha');
});

test('unified departments: formatDepartmentList preserves order and uses names', () => {
  const names = new Map([['B', 'Beta Live']]);
  assert.equal(formatDepartmentList(['B', 'C'], names), 'Beta Live, C');
});