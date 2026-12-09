import assert from 'node:assert/strict';
import test from 'node:test';
import { Department, InventoryLocation } from '@prisma/client';
import {
  DepartmentPrepLocationError,
  departmentPrepAvailability,
  inventoryLocationForDepartment,
} from '@/lib/domains/manufacturing/departmentStockLocation';

const EXPECTED: Record<Department, InventoryLocation> = {
  [Department.PRODUCE]: InventoryLocation.Kitchen_Prep,
  [Department.DELI_KITCHEN]: InventoryLocation.Kitchen_Prep,
  [Department.DAIRY]: InventoryLocation.Main_Storage,
  [Department.BAKERY]: InventoryLocation.Main_Storage,
  [Department.PANTRY]: InventoryLocation.Main_Storage,
  [Department.GROCERY]: InventoryLocation.Main_Storage,
  [Department.BEER_ALCOHOL]: InventoryLocation.Main_Storage,
};

test('each department resolves to its current prep location', () => {
  for (const department of Object.values(Department)) {
    assert.equal(
      inventoryLocationForDepartment(department),
      EXPECTED[department],
      department
    );
  }
});

test('an unmapped department surfaces through prep availability', () => {
  assert.throws(
    () => departmentPrepAvailability('NOT_A_DEPARTMENT', {}),
    (error: unknown) => {
      assert.ok(error instanceof DepartmentPrepLocationError);
      assert.equal(error.code, 'NO_PREP_LOCATION');
      assert.equal(error.statusCode, 422);
      assert.match(error.message, /no prep location/i);
      assert.match(error.message, /NOT_A_DEPARTMENT/);
      return true;
    }
  );
});

test('a department with no prep location throws', () => {
  assert.throws(
    () => inventoryLocationForDepartment('NOT_A_DEPARTMENT' as Department),
    (error: unknown) => {
      assert.ok(error instanceof DepartmentPrepLocationError);
      assert.match(error.message, /no prep location/i);
      assert.match(error.message, /NOT_A_DEPARTMENT/);
      return true;
    }
  );
});
