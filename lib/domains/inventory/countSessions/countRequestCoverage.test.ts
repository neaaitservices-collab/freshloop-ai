import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import {
  departmentWideCoverageDepartment,
  storeDepartmentsCoverageMet,
  type CountSessionScopeSnapshot,
} from '@/lib/domains/inventory/countSessions/countRequests';

test('storeDepartmentsCoverageMet returns false when no departments are required', () => {
  assert.equal(storeDepartmentsCoverageMet([], []), false);
});

test('storeDepartmentsCoverageMet returns true when every required department is department-wide approved', () => {
  const approved: CountSessionScopeSnapshot[] = [
    { scopeDepartment: 'PRODUCE', scopeLocation: null },
    { scopeDepartment: 'DAIRY', scopeLocation: null },
  ];
  assert.equal(storeDepartmentsCoverageMet(['PRODUCE', 'DAIRY'], approved), true);
});

test('storeDepartmentsCoverageMet returns false when a required department is missing', () => {
  const approved: CountSessionScopeSnapshot[] = [{ scopeDepartment: 'PRODUCE', scopeLocation: null }];
  assert.equal(storeDepartmentsCoverageMet(['PRODUCE', 'DAIRY'], approved), false);
});

test('location-only approved sessions do not count toward department coverage', () => {
  const locationOnly: CountSessionScopeSnapshot = {
    scopeDepartment: 'PRODUCE',
    scopeLocation: InventoryLocation.Main_Storage,
  };
  assert.equal(departmentWideCoverageDepartment(locationOnly), null);
  assert.equal(
    storeDepartmentsCoverageMet(['PRODUCE'], [locationOnly]),
    false
  );
  const locationWithoutDepartment: CountSessionScopeSnapshot = {
    scopeDepartment: null,
    scopeLocation: InventoryLocation.Main_Storage,
  };
  assert.equal(
    storeDepartmentsCoverageMet(['GROCERY'], [locationWithoutDepartment]),
    false
  );
});