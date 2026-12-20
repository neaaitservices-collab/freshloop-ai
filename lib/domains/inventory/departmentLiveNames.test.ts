import assert from 'node:assert/strict';
import test from 'node:test';
import { formatFiscalCountDueLabel } from '@/lib/domains/inventory/countSessions/fiscalCountDue';
import {
  categoryForRow,
  groupInventoryRows,
} from '@/lib/domains/inventory/inventoryCatalog';
import { groupSubInventoryByDepartment } from '@/lib/domains/inventory/subInventorySections';
import type { StockLevel } from '@/lib/domains/inventory/stock';

function level(partial: Partial<StockLevel> & Pick<StockLevel, 'productId' | 'name' | 'department'>): StockLevel {
  return {
    barcode: null,
    supplier: 'Supplier',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    yieldMultiplier: null,
    packMeasureUnit: null,
    yieldMeasureUnit: null,
    unitCost: 1,
    onHand: 1,
    onHandCases: 1,
    kitchenPrepQty: 0,
    productionQty: 0,
    storageQty: 0,
    isManufactured: false,
    parCases: 1,
    receiveCaseCost: null,
    caseRetailPrice: null,
    retailPrice: 1,
    regularRetailPrice: 1,
    daysRemaining: 1,
    rotationMode: 'FIFO',
    productType: 'retail',
    ...partial,
  } as StockLevel;
}

test('unified departments: groupInventoryRows labels the group with row.departmentName when set', () => {
  const row = level({
    productId: 'b',
    name: 'Kit',
    department: 'FRESH_MEALS',
    departmentName: 'Fresh Meals and Salads',
  });
  const groups = groupInventoryRows([row], 'department');
  assert.equal(groups[0]?.label, 'Fresh Meals and Salads');
});

test('unified departments: groupInventoryRows keeps static label when departmentName is absent', () => {
  const row = level({ productId: 'c', name: 'Apple', department: 'PRODUCE' });
  const groups = groupInventoryRows([row], 'department');
  assert.equal(groups[0]?.label, 'Produce');
});

test('unified departments: groupSubInventoryByDepartment respects live names and order', () => {
  const names = new Map([['CUSTOM', 'Custom Live']]);
  const order = ['CUSTOM', 'PRODUCE'];
  const grouped = groupSubInventoryByDepartment(
    [
      { department: 'PRODUCE', productId: '1', name: 'A', onHand: 1 },
      { department: 'CUSTOM', productId: '2', name: 'B', onHand: 1 },
    ],
    { names, order }
  );
  assert.equal(grouped[0]?.label, 'Custom Live');
  assert.equal(grouped[0]?.key, 'CUSTOM');
});

test('unified departments: groupSubInventoryByDepartment without options matches legacy labels', () => {
  const grouped = groupSubInventoryByDepartment([
    { department: 'DAIRY', productId: '1', name: 'Milk', onHand: 1 },
  ]);
  assert.equal(grouped[0]?.label, 'Dairy');
});

test('unified departments: formatFiscalCountDueLabel with and without live names', () => {
  const names = new Map([
    ['DAIRY', 'Dairy Live'],
    ['PRODUCE', 'Produce Live'],
  ]);
  assert.equal(
    formatFiscalCountDueLabel('DEPARTMENTS', ['DAIRY', 'PRODUCE'], names),
    'fiscal count — Dairy Live, Produce Live'
  );
  assert.equal(
    formatFiscalCountDueLabel('DEPARTMENTS', ['DAIRY', 'PRODUCE']),
    'fiscal count — DAIRY, PRODUCE'
  );
});