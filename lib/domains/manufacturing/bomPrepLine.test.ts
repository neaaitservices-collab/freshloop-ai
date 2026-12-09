import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Department, InventoryLocation } from '@prisma/client';
import { formatBomIngredientNeedLine } from '@/lib/domains/manufacturing/bomPrepLine';
import { departmentPrepAvailability } from '@/lib/domains/manufacturing/departmentStockLocation';

const QTY = {
  [InventoryLocation.Kitchen_Prep]: 3,
  [InventoryLocation.Main_Storage]: 4,
  [InventoryLocation.Retail_Floor]: 88,
} as const;

test('on-hand for any department is kitchen prep', () => {
  const produce = departmentPrepAvailability(Department.PRODUCE, QTY);
  assert.equal(produce.location, InventoryLocation.Kitchen_Prep);
  assert.equal(produce.locationName, 'Kitchen Prep');
  assert.equal(produce.onHand, 3);
  assert.equal(
    formatBomIngredientNeedLine({
      neededQty: 1,
      unit: 'UNIT',
      locationName: produce.locationName,
      onHand: produce.onHand,
      unitCost: 2,
    }),
    'Needs 1 UNIT · On hand at Kitchen Prep: 3 · $2.00/unit'
  );

  const grocery = departmentPrepAvailability(Department.GROCERY, QTY);
  assert.equal(grocery.location, InventoryLocation.Kitchen_Prep);
  assert.equal(grocery.onHand, 3);
  assert.equal(
    formatBomIngredientNeedLine({
      neededQty: 1,
      unit: 'LBS',
      locationName: grocery.locationName,
      onHand: grocery.onHand,
      unitCost: 2.5,
    }),
    'Needs 1 LBS · On hand at Kitchen Prep: 3 · $2.50/unit'
  );

  const dairy = departmentPrepAvailability(Department.DAIRY, QTY);
  assert.equal(dairy.location, InventoryLocation.Kitchen_Prep);
  assert.equal(dairy.onHand, 3);
});

test('deli prep on-hand follows the same kitchen location as produce', () => {
  const deli = departmentPrepAvailability(Department.DELI_KITCHEN, {
    [InventoryLocation.Kitchen_Prep]: 3,
    [InventoryLocation.Main_Storage]: 9,
  });
  assert.equal(deli.location, InventoryLocation.Kitchen_Prep);
  assert.equal(deli.onHand, 3);
});

test('a missing department still resolves through the prep location helper', () => {
  const fallback = departmentPrepAvailability(null, {
    [InventoryLocation.Kitchen_Prep]: 1,
  });
  assert.equal(fallback.location, InventoryLocation.Kitchen_Prep);
  assert.equal(fallback.onHand, 1);
});

test('production modal prints the need line instead of in-production stock', () => {
  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.equal(modal.includes('In production:'), false);
  assert.match(modal, /formatBomIngredientNeedLine/);
  assert.match(modal, /neededQty: scaledStandardQty/);
  assert.match(modal, /onHand: ing\.prepOnHand/);
  assert.equal(modal.includes('inventoryLocationForDepartment'), false);
});