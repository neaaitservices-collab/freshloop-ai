import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_DEPARTMENTS, departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import {
  RECEIVING_DEPARTMENTS,
  inferLineDepartment,
  receivingDepartment,
  receivingDepartmentFieldErrors,
  receivingLineNeedsDepartmentPick,
  resolveReceivingDepartment,
} from '@/lib/domains/inventory/receivingDepartment';

test('a grocery line maps to grocery and the catalogue offers Grocery', () => {
  assert.equal(resolveReceivingDepartment({ itemName: 'Paper Towels' }), 'GROCERY');
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Whole Milk', explicitDepartment: 'GROCERY' }),
    'GROCERY'
  );
  assert.equal(departmentLabel('GROCERY'), 'Grocery');
  assert.ok(CATALOG_DEPARTMENTS.includes('GROCERY'));
  assert.ok(RECEIVING_DEPARTMENTS.includes('GROCERY'));
});

test('dairy, bakery, and pantry lines map from the item name', () => {
  assert.equal(resolveReceivingDepartment({ itemName: 'Whole Milk' }), 'DAIRY');
  assert.equal(resolveReceivingDepartment({ itemName: 'Sourdough Loaf' }), 'BAKERY');
  assert.equal(resolveReceivingDepartment({ itemName: 'Olive Oil' }), 'PANTRY');
});

test('a produce line stays produce and a deli line is not left out', () => {
  assert.equal(resolveReceivingDepartment({ itemName: 'Lemons' }), 'PRODUCE');
  assert.equal(resolveReceivingDepartment({ itemName: 'Rotisserie Chicken' }), 'DELI_KITCHEN');
});

test('an unknown item does not become produce', () => {
  assert.equal(resolveReceivingDepartment({ itemName: 'Mystery Gadget' }), null);
});

test('an explicit line department wins over the receive-screen default', () => {
  assert.equal(
    resolveReceivingDepartment({
      itemName: 'Whole Milk',
      explicitDepartment: 'GROCERY',
      screenDepartment: 'DAIRY',
    }),
    'GROCERY'
  );
});

test('an explicit department wins over the item name', () => {
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Whole Milk', explicitDepartment: 'BAKERY' }),
    'BAKERY'
  );
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Whole Milk', explicitDepartment: 'DELI_KITCHEN' }),
    'DELI_KITCHEN'
  );
});

test('supplier and category are used before the name, and an assumed department is not a choice', () => {
  assert.equal(
    resolveReceivingDepartment({ itemName: 'House Brand 12', supplier: 'North Dairy' }),
    'DAIRY'
  );
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Item 12', category: 'Bakery' }),
    'BAKERY'
  );
  assert.equal(
    resolveReceivingDepartment({
      itemName: 'Whole Milk',
      explicitDepartment: 'PRODUCE',
      departmentAssumed: true,
    }),
    'DAIRY'
  );
});

test('an unclear line with no pick blocks the save, and a pick clears only that line', () => {
  const lines = [
    { itemName: 'Whole Milk', externalLogId: 'milk' },
    { itemName: 'Mystery Gadget', externalLogId: 'gadget' },
  ];
  const blocked = receivingDepartmentFieldErrors(lines, []);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]?.field, 'department');
  assert.equal(blocked[0]?.itemName, 'Mystery Gadget');
  assert.equal(receivingLineNeedsDepartmentPick({ itemName: 'Mystery Gadget' }), true);
  assert.equal(receivingLineNeedsDepartmentPick({ itemName: 'Lemons' }), false);
  const picked = receivingDepartmentFieldErrors(
    lines.map((line) =>
      line.externalLogId === 'gadget' ? { ...line, screenDepartment: 'DELI_KITCHEN' } : line
    ),
    []
  );
  assert.deepEqual(picked, []);
});

test('beer, ale, lager, ipa, and stout lines are beer and alcohol', () => {
  for (const name of [
    'Headspace IPA',
    'Harvest Gold Lager',
    'Holiday Stout',
    'Disco Blonde Ale',
    'Biscuit Lager',
    'Headwaters Red Ale',
  ]) {
    assert.equal(resolveReceivingDepartment({ itemName: name }), 'BEER_ALCOHOL', name);
    assert.equal(inferLineDepartment(name, 'Harvest'), 'BEER_ALCOHOL', name);
  }
  assert.equal(resolveReceivingDepartment({ itemName: 'Blueberry' }), 'PRODUCE');
  assert.equal(inferLineDepartment('Blueberry', 'Harvest'), 'PRODUCE');
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Headspace IPA', supplier: 'Dairy Brewing' }),
    'BEER_ALCOHOL'
  );
  assert.equal(inferLineDepartment('Headspace IPA', 'Dairy Brewing'), 'BEER_ALCOHOL');
  for (const name of ['Ginger Ale', 'Root Beer', 'Cold Brew', 'Wine Vinegar', 'Cooking Wine']) {
    assert.notEqual(resolveReceivingDepartment({ itemName: name }), 'BEER_ALCOHOL', name);
    assert.notEqual(inferLineDepartment(name), 'BEER_ALCOHOL', name);
  }
  assert.equal(resolveReceivingDepartment({ itemName: 'Wine Vinegar' }), 'PANTRY');
  assert.equal(departmentLabel('BEER_ALCOHOL'), 'Beer & Alcohol');
  assert.ok(CATALOG_DEPARTMENTS.includes('BEER_ALCOHOL'));
  assert.ok(RECEIVING_DEPARTMENTS.includes('BEER_ALCOHOL'));
});

test('a produce placeholder does not keep a beer or dairy name out of its department', () => {
  assert.equal(
    resolveReceivingDepartment({
      itemName: 'Disco Blonde Ale',
      explicitDepartment: 'PRODUCE',
      supplier: 'Cold Springs Brewery',
    }),
    'BEER_ALCOHOL'
  );
  assert.equal(receivingDepartment('Beer & Alcohol'), 'BEER_ALCOHOL');
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Whole Milk', explicitDepartment: 'PRODUCE' }),
    'DAIRY'
  );
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Mystery Gadget', explicitDepartment: 'PRODUCE' }),
    'PRODUCE'
  );
  assert.equal(
    resolveReceivingDepartment({
      itemName: 'Blueberry',
      explicitDepartment: 'PRODUCE',
      supplier: 'Cold Springs Brewery',
    }),
    'PRODUCE'
  );
});

test('new-supplier inference does not use a receive-screen department', () => {
  assert.equal(inferLineDepartment('Mystery Gadget', 'North Market'), null);
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Mystery Gadget', screenDepartment: 'DELI_KITCHEN' }),
    'DELI_KITCHEN'
  );
});

test('an unclear item uses the receive-screen department', () => {
  assert.equal(
    resolveReceivingDepartment({ itemName: 'Mystery Gadget', screenDepartment: 'DELI_KITCHEN' }),
    'DELI_KITCHEN'
  );
  assert.equal(
    resolveReceivingDepartment({
      itemName: 'Whole Milk',
      screenDepartment: 'PANTRY',
    }),
    'DAIRY'
  );
});
