import assert from 'node:assert/strict';
import test from 'node:test';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import {
  canonicalDepartmentCode,
  groupInventoryRows,
  matchesStoredDepartment,
} from '@/lib/domains/inventory/inventoryCatalog';

function row(department: string, name: string): StockLevel {
  return {
    productId: name,
    name,
    barcode: null,
    supplier: 'Vendor',
    department,
    category: department,
    productType: 'units',
    origin: null,
    unitType: 'units',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 1,
    onHand: 1,
    kitchenPrepQty: 0,
    parUnits: 1,
    onHandCases: 1,
    parCases: 1,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    caseRetailPrice: null,
    retailPrice: null,
    regularRetailPrice: null,
    isMarkdown: false,
    markdownPct: null,
    daysRemaining: 7,
    shelfLifeLabel: '7d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 7,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    hasStockHistory: true,
    lastReceiptAt: null,
  };
}

test('canonicalDepartmentCode merges enum codes, labels, and casing', () => {
  assert.equal(canonicalDepartmentCode('PRODUCE'), 'PRODUCE');
  assert.equal(canonicalDepartmentCode('produce'), 'PRODUCE');
  assert.equal(canonicalDepartmentCode('Produce'), 'PRODUCE');
  assert.equal(canonicalDepartmentCode(' PRODUCE '), 'PRODUCE');
  assert.equal(canonicalDepartmentCode('Bakery'), 'BAKERY');
  assert.equal(canonicalDepartmentCode('Deli / Production'), 'DELI_KITCHEN');
  assert.equal(canonicalDepartmentCode('FLORAL'), 'FLORAL');
});

test('matchesStoredDepartment compares canonical codes', () => {
  assert.equal(matchesStoredDepartment('Produce', 'PRODUCE'), true);
  assert.equal(matchesStoredDepartment('PRODUCE', 'produce'), true);
  assert.equal(matchesStoredDepartment('DAIRY', 'PRODUCE'), false);
});

test('groupInventoryRows merges rows that share one department after normalization', () => {
  const rows = [
    row('PRODUCE', 'Apples'),
    row('Produce', 'Bananas'),
    row(' produce ', 'Carrots'),
    row('BAKERY', 'Rolls'),
    row('Bakery', 'Baguette'),
  ];
  const groups = groupInventoryRows(rows, 'department');
  assert.equal(groups.length, 2);
  const produce = groups.find((group) => group.key === 'PRODUCE');
  const bakery = groups.find((group) => group.key === 'BAKERY');
  assert.ok(produce);
  assert.ok(bakery);
  assert.equal(produce.label, 'Produce');
  assert.equal(bakery.label, 'Bakery');
  assert.equal(produce.rows.length, 3);
  assert.equal(bakery.rows.length, 2);
});

test('121 rows with mixed produce labels collapse to one produce group of 69', () => {
  const rows: StockLevel[] = [];
  for (let index = 0; index < 69; index += 1) {
    const department = index % 3 === 0 ? 'Produce' : index % 3 === 1 ? ' produce ' : 'PRODUCE';
    rows.push(row(department, `Produce ${index}`));
  }
  for (let index = 0; index < 52; index += 1) {
    rows.push(row(index % 2 === 0 ? 'DAIRY' : 'BAKERY', `Other ${index}`));
  }
  assert.equal(rows.length, 121);
  const groups = groupInventoryRows(rows, 'department');
  const produceGroups = groups.filter((group) => group.key === 'PRODUCE');
  assert.equal(produceGroups.length, 1);
  assert.equal(produceGroups[0]?.rows.length, 69);
  assert.equal(produceGroups[0]?.label, 'Produce');
});