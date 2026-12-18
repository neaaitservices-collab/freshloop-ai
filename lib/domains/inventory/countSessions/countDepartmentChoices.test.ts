import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildDepartmentStartPayload,
  COUNT_DEPARTMENT_OPTIONS,
  DEFAULT_COUNT_DEPARTMENT,
} from '@/lib/domains/inventory/countSessions/countDepartmentChoices';

test('COUNT_DEPARTMENT_OPTIONS lists seven departments in store order', () => {
  assert.equal(COUNT_DEPARTMENT_OPTIONS.length, 7);
  assert.deepEqual(
    COUNT_DEPARTMENT_OPTIONS.map((option) => option.value),
    [
      'PRODUCE',
      'DAIRY',
      'BAKERY',
      'PANTRY',
      'DELI_KITCHEN',
      'GROCERY',
      'BEER_ALCOHOL',
    ]
  );
  assert.deepEqual(
    COUNT_DEPARTMENT_OPTIONS.map((option) => option.label),
    [
      'Produce',
      'Dairy',
      'Bakery',
      'Pantry',
      'Deli / Kitchen',
      'Grocery',
      'Beer & Alcohol',
    ]
  );
});

test('DEFAULT_COUNT_DEPARTMENT is PRODUCE and matches an option', () => {
  assert.equal(DEFAULT_COUNT_DEPARTMENT, 'PRODUCE');
  assert.ok(COUNT_DEPARTMENT_OPTIONS.some((option) => option.value === DEFAULT_COUNT_DEPARTMENT));
});

test('buildDepartmentStartPayload scopes department-wide with null location', () => {
  for (const option of COUNT_DEPARTMENT_OPTIONS) {
    assert.deepEqual(buildDepartmentStartPayload(option.value), {
      scopeDepartment: option.value,
      scopeLocation: null,
    });
  }
});

test('inventory counts page starts department-wide sessions from the dropdown', () => {
  const page = readFileSync('app/inventory/counts/page.tsx', 'utf8');
  assert.match(page, />Department<\/label>/);
  assert.equal(page.includes('>Location</label>'), false);
  assert.match(page, /DEFAULT_COUNT_DEPARTMENT/);
  assert.match(page, /buildDepartmentStartPayload/);
  assert.match(page, /COUNT_DEPARTMENT_OPTIONS/);
  assert.equal(page.includes('COUNT_LOCATIONS'), false);
  assert.equal(page.includes('Department (all locations)'), false);
  assert.equal(page.includes('<optgroup'), false);
  assert.equal(page.includes('dept:'), false);
  assert.equal(page.includes('parseStartChoice'), false);
  assert.match(page, /Start count session/);
  assert.match(page, /Request fiscal count/);
  assert.match(page, /locationLabel\(/);
});