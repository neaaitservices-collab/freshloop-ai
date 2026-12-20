import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildDepartmentStartPayload,
  countPickerDepartments,
  defaultCountDepartment,
  parseCountDepartmentSelectValue,
} from '@/lib/domains/inventory/countSessions/countDepartmentChoices';

const SAMPLE_OPTIONS = [
  { code: 'PRODUCE', name: 'Produce' },
  { code: 'DAIRY', name: 'Dairy' },
  { code: 'DELI_KITCHEN', name: 'Deli / Production' },
  { code: 'FRESH_MEALS', name: 'Fresh Meals and Salads' },
  { code: 'UNCATEGORIZED', name: 'Uncategorized' },
];

test('unified departments: countPickerDepartments excludes UNCATEGORIZED and keeps order', () => {
  const choices = countPickerDepartments(SAMPLE_OPTIONS);
  assert.deepEqual(
    choices.map((c) => c.code),
    ['PRODUCE', 'DAIRY', 'DELI_KITCHEN', 'FRESH_MEALS']
  );
});

test('unified departments: countPickerDepartments includes custom department live name', () => {
  const choices = countPickerDepartments(SAMPLE_OPTIONS);
  const custom = choices.find((c) => c.code === 'FRESH_MEALS');
  assert.equal(custom?.label, 'Fresh Meals and Salads');
});

test('unified departments: countPickerDepartments uses supplied Deli name not hardcoded kitchen', () => {
  const choices = countPickerDepartments(SAMPLE_OPTIONS);
  assert.equal(choices.find((c) => c.code === 'DELI_KITCHEN')?.label, 'Deli / Production');
});

test('unified departments: defaultCountDepartment is first choice or null when empty', () => {
  const choices = countPickerDepartments(SAMPLE_OPTIONS);
  assert.equal(defaultCountDepartment(choices), 'PRODUCE');
  assert.equal(defaultCountDepartment([]), null);
});

test('unified departments: buildDepartmentStartPayload and parse round-trip custom code', () => {
  const payload = buildDepartmentStartPayload('FRESH_MEALS');
  assert.deepEqual(payload, { scopeDepartment: 'FRESH_MEALS', scopeLocation: null });
  assert.equal(parseCountDepartmentSelectValue('FRESH_MEALS'), 'FRESH_MEALS');
});

test('unified departments: inventory counts page starts department-wide sessions from the dropdown', () => {
  const page = readFileSync('app/inventory/counts/page.tsx', 'utf8');
  assert.match(page, />Department<\/label>/);
  assert.equal(page.includes('>Location</label>'), false);
  assert.match(page, /buildDepartmentStartPayload/);
  assert.match(page, /countPickerDepartments/);
  assert.equal(page.includes('COUNT_LOCATIONS'), false);
  assert.match(page, /Start count session/);
});