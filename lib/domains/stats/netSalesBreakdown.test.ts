import assert from 'node:assert/strict';
import test from 'node:test';
import { foldSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import {
  buildNetSalesBreakdown,
  formatNetSalesUnits,
  readNetSalesBreakdown,
  type NetSalesRawRow,
} from '@/lib/domains/stats/netSalesBreakdown';
import { fromCents, roundCad } from '@/lib/utils/money';

const names = new Map<string, string>([['CUSTOM_DEPT', 'Live Custom Name']]);

test('buildNetSalesBreakdown department buckets match foldSalesMarginByDepartment', () => {
  const raw: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'p1',
      productName: 'Apples',
      unitType: 'KG',
      salesCents: 1000,
      units: 2,
    },
    {
      department: 'PRODUCE',
      kitchen: 1,
      productId: 'k1',
      productName: 'Prep salad',
      unitType: 'UNIT',
      salesCents: 500,
      units: 1,
    },
    {
      department: 'CUSTOM_DEPT',
      kitchen: 0,
      productId: 'c1',
      productName: 'Custom item',
      unitType: null,
      salesCents: 200,
      units: 3,
    },
    {
      department: '',
      kitchen: 0,
      productId: 'o1',
      productName: 'Mystery',
      unitType: 'UNIT',
      salesCents: 100,
      units: 1,
    },
  ];
  const marginGroups = raw.map((row) => ({
    department: row.department ?? '',
    kitchen: row.kitchen,
    sales_cents: row.salesCents,
    margin_cents: row.salesCents,
    cogs_cents: 0,
  }));
  const marginRows = foldSalesMarginByDepartment(marginGroups, names);
  const breakdown = buildNetSalesBreakdown(raw, names);

  for (const margin of marginRows) {
    const dept = breakdown.departments.find((d) => d.id === margin.id);
    assert.ok(dept, `missing department ${margin.id}`);
    assert.equal(dept.sales, margin.sales);
    assert.equal(dept.label, margin.label);
  }
  assert.ok(breakdown.departments.some((d) => d.id === 'kitchen'));
  assert.ok(breakdown.departments.some((d) => d.id === 'produce'));
  assert.ok(breakdown.departments.some((d) => d.label === 'Live Custom Name'));
  assert.ok(breakdown.departments.some((d) => d.id === 'other'));
});

test('departments sorted by sales desc then label A–Z', () => {
  const breakdown = buildNetSalesBreakdown([
    {
      department: 'GROCERY',
      kitchen: 0,
      productId: 'g',
      productName: 'G',
      unitType: 'UNIT',
      salesCents: 500,
      units: 1,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'a',
      productName: 'A',
      unitType: 'UNIT',
      salesCents: 500,
      units: 1,
    },
    {
      department: 'DELI',
      kitchen: 0,
      productId: 'd',
      productName: 'D',
      unitType: 'UNIT',
      salesCents: 1000,
      units: 1,
    },
  ]);
  assert.deepEqual(
    breakdown.departments.map((d) => d.label),
    ['Deli', 'Grocery', 'Produce']
  );
});

test('items sorted by sales, units, name, productId', () => {
  const breakdown = buildNetSalesBreakdown([
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'z',
      productName: 'Zebra',
      unitType: 'UNIT',
      salesCents: 100,
      units: 5,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'a',
      productName: 'Apple',
      unitType: 'UNIT',
      salesCents: 200,
      units: 1,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'b',
      productName: 'Banana',
      unitType: 'UNIT',
      salesCents: 200,
      units: 3,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'c',
      productName: 'Cherry',
      unitType: 'UNIT',
      salesCents: 200,
      units: 3,
    },
  ]);
  const items = breakdown.departments[0]?.items ?? [];
  assert.deepEqual(
    items.map((i) => i.name),
    ['Banana', 'Cherry', 'Apple', 'Zebra']
  );
});

test('same product in retail and kitchen appears under both departments', () => {
  const breakdown = buildNetSalesBreakdown([
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'shared',
      productName: 'Tomato',
      unitType: 'UNIT',
      salesCents: 300,
      units: 2,
    },
    {
      department: 'PRODUCE',
      kitchen: 1,
      productId: 'shared',
      productName: 'Tomato',
      unitType: 'UNIT',
      salesCents: 150,
      units: 1,
    },
  ]);
  const produce = breakdown.departments.find((d) => d.id === 'produce');
  const kitchen = breakdown.departments.find((d) => d.id === 'kitchen');
  assert.equal(produce?.items.length, 1);
  assert.equal(kitchen?.items.length, 1);
  assert.equal(breakdown.totalSales, 4.5);
});

test('exact reconciliation in cents without float drift', () => {
  const raw: NetSalesRawRow[] = [
    { department: 'PRODUCE', kitchen: 0, productId: 'a', productName: 'A', unitType: 'UNIT', salesCents: 33, units: 1 },
    { department: 'PRODUCE', kitchen: 0, productId: 'b', productName: 'B', unitType: 'UNIT', salesCents: 33, units: 1 },
    { department: 'GROCERY', kitchen: 0, productId: 'c', productName: 'C', unitType: 'UNIT', salesCents: 33, units: 1 },
    { department: 'GROCERY', kitchen: 0, productId: 'd', productName: 'D', unitType: 'UNIT', salesCents: 3333, units: 1 },
  ];
  const breakdown = buildNetSalesBreakdown(raw);
  const deptSum = breakdown.departments.reduce((s, d) => s + d.sales, 0);
  const itemSum = breakdown.departments.reduce(
    (s, d) => s + d.items.reduce((is, i) => is + i.sales, 0),
    0
  );
  const inputTotal = fromCents(raw.reduce((s, r) => s + r.salesCents, 0));
  assert.equal(breakdown.totalSales, 34.32);
  assert.equal(breakdown.totalSales, inputTotal);
  assert.equal(fromCents(33 + 33 + 33), 0.99);
  assert.equal(roundCad(deptSum), breakdown.totalSales);
  assert.equal(roundCad(itemSum), breakdown.totalSales);
});

test('empty and zero rows dropped; non-finite treated as zero', () => {
  assert.deepEqual(buildNetSalesBreakdown([]), { totalSales: 0, departments: [] });
  const breakdown = buildNetSalesBreakdown([
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'x',
      productName: 'X',
      unitType: 'UNIT',
      salesCents: Number.NaN,
      units: Number.NaN,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'y',
      productName: 'Y',
      unitType: 'UNIT',
      salesCents: 0,
      units: 0,
    },
  ]);
  assert.deepEqual(breakdown, { totalSales: 0, departments: [] });
});

test('null productId maps to unmapped POS sales', () => {
  const breakdown = buildNetSalesBreakdown([
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: null,
      productName: null,
      unitType: null,
      salesCents: 250,
      units: 2,
    },
  ]);
  const item = breakdown.departments[0]?.items[0];
  assert.equal(item?.productId, 'unmapped');
  assert.equal(item?.name, 'Unmapped POS sales');
  assert.equal(breakdown.totalSales, 2.5);
});

test('formatNetSalesUnits', () => {
  assert.equal(formatNetSalesUnits(12, null), '12');
  assert.equal(formatNetSalesUnits(3.5, 'KG'), '3.5 kg');
  assert.equal(formatNetSalesUnits(0.25, 'LBS'), '0.25 lb');
  assert.equal(formatNetSalesUnits(1.234, 'LITER'), '1.23 L');
  assert.equal(formatNetSalesUnits(2, 'UNIT'), '2');
  assert.equal(formatNetSalesUnits(1, 'BUNCH'), '1');
});

test('readNetSalesBreakdown defensive parsing', () => {
  assert.equal(readNetSalesBreakdown(undefined), undefined);
  assert.equal(readNetSalesBreakdown(null), null);
  assert.equal(readNetSalesBreakdown('nope'), null);
  const valid = {
    totalSales: 10,
    departments: [
      {
        id: 'produce',
        label: 'Produce',
        sales: 10,
        items: [
          { productId: 'p1', name: 'Apple', unitType: 'KG', units: 1, sales: 10 },
          { productId: '', name: 'Bad', unitType: null, units: 1, sales: 1 },
        ],
      },
      { id: '', label: 'Bad dept', sales: 1, items: [] },
    ],
  };
  const parsed = readNetSalesBreakdown(valid);
  assert.ok(parsed);
  assert.equal(parsed.totalSales, 10);
  assert.equal(parsed.departments.length, 1);
  assert.equal(parsed.departments[0]?.items.length, 1);
  const roundTrip = readNetSalesBreakdown(parsed);
  assert.deepEqual(roundTrip, parsed);
});