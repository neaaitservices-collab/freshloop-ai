import assert from 'node:assert/strict';
import test from 'node:test';
import { Department, InventoryLocation } from '@prisma/client';
import {
  DepartmentPrepLocationError,
  departmentPrepAvailability,
  inventoryLocationForDepartment,
} from '@/lib/domains/manufacturing/departmentStockLocation';

test('every catalog department consumes batch ingredients from kitchen prep', () => {
  for (const department of Object.values(Department)) {
    assert.equal(
      inventoryLocationForDepartment(department),
      InventoryLocation.Kitchen_Prep,
      department
    );
  }
});

test('dairy and deli prep availability read kitchen prep on-hand', () => {
  const onHand = {
    [InventoryLocation.Kitchen_Prep]: 6,
    [InventoryLocation.Main_Storage]: 99,
  } as const;
  assert.equal(departmentPrepAvailability(Department.DAIRY, onHand).onHand, 6);
  assert.equal(departmentPrepAvailability(Department.DELI_KITCHEN, onHand).onHand, 6);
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