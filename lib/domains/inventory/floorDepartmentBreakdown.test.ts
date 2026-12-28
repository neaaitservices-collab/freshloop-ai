import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandRowsByFloorDepartment,
  matchesRowDepartment,
} from '@/lib/domains/inventory/floorDepartmentShared';
import {
  applyInventoryFilters,
  EMPTY_INVENTORY_FILTERS,
  groupInventoryRows,
} from '@/lib/domains/inventory/inventoryCatalog';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function row(partial: Partial<StockLevel> & Pick<StockLevel, 'productId' | 'name'>): StockLevel {
  return {
    supplier: 'S',
    department: 'PRODUCE',
    category: 'Produce',
    productType: 'grocery',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 1,
    onHand: 10,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: null,
    regularRetailPrice: null,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    barcode: null,
    ...partial,
  };
}

test('matchesRowDepartment uses floorDepartmentKey when set', () => {
  const sliced = row({
    productId: 'p1',
    name: 'Tomato',
    department: 'PRODUCE',
    floorDepartmentKey: 'DAIRY',
    onHand: 4,
  });
  assert.equal(matchesRowDepartment(sliced, 'DAIRY'), true);
  assert.equal(matchesRowDepartment(sliced, 'PRODUCE'), false);
});

test('expandRowsByFloorDepartment splits without double-counting onHand', () => {
  const base = row({
    productId: 'p1',
    name: 'Mix',
    onHand: 10,
    floorDepartmentBreakdown: [
      { department: 'PRODUCE', qty: 6 },
      { department: 'DELI_KITCHEN', qty: 4 },
    ],
  });
  const expanded = expandRowsByFloorDepartment([base]);
  assert.equal(expanded.length, 2);
  assert.equal(
    expanded.reduce((sum, r) => sum + r.onHand, 0),
    10
  );
});

test('single-slice row gets floorDepartmentKey for filters and grouping', () => {
  const catalogDeli = row({
    productId: 'p2',
    name: 'Salad',
    department: 'DELI_KITCHEN',
    onHand: 7,
    floorDepartmentBreakdown: [{ department: 'PRODUCE', qty: 7 }],
  });
  const expanded = expandRowsByFloorDepartment([catalogDeli]);
  assert.equal(expanded.length, 1);
  assert.equal(expanded[0].floorDepartmentKey, 'PRODUCE');
  assert.equal(matchesRowDepartment(expanded[0], 'PRODUCE'), true);
  assert.equal(matchesRowDepartment(expanded[0], 'DELI_KITCHEN'), false);
  const filtered = applyInventoryFilters(expanded, {
    ...EMPTY_INVENTORY_FILTERS,
    department: 'PRODUCE',
  });
  assert.equal(filtered.length, 1);
  const grouped = groupInventoryRows([catalogDeli], 'department');
  const produceGroup = grouped.find((g) => g.key === 'PRODUCE');
  assert.ok(produceGroup);
  assert.equal(produceGroup.rows.length, 1);
  const allOnHand = grouped.reduce((sum, g) => sum + g.rows.reduce((s, r) => s + r.onHand, 0), 0);
  assert.equal(allOnHand, 7);
});