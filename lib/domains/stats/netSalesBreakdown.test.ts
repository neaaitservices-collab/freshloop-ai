import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';
import { departmentBucket } from '@/lib/domains/executive/roiMath';
import {
  buildNetSalesBreakdown,
  formatNetSalesUnits,
  readNetSalesBreakdown,
  type NetSalesRawRow,
} from '@/lib/domains/stats/netSalesBreakdown';
import { fromCents } from '@/lib/utils/money';

const names = new Map<string, string>([['CUSTOM_REF', 'Custom Live Name']]);

/** Mirrors foldSalesMarginByDepartment sales totals (importing that module loads prisma/server-only in tests). */
function foldedDepartmentSales(
  groups: ReadonlyArray<{ department: string; kitchen: number; sales_cents: number }>,
  nameMap?: ReadonlyMap<string, string>
): Array<{ id: string; label: string; sales: number }> {
  const byBucket = new Map<string, { label: string; salesCents: number }>();
  for (const group of groups) {
    const bucket = departmentBucket({
      fromLocation: group.kitchen > 0 ? 'Kitchen_Prep' : 'Retail_Floor',
      referenceId: null,
      notes: null,
      department: group.department ?? '',
    });
    const liveLabel = resolveDepartmentName(group.department, nameMap);
    const current = byBucket.get(bucket.id) ?? {
      label: liveLabel || bucket.label,
      salesCents: 0,
    };
    current.salesCents += group.sales_cents;
    byBucket.set(bucket.id, current);
  }
  return [...byBucket.entries()].map(([id, entry]) => ({
    id,
    label: entry.label,
    sales: fromCents(entry.salesCents),
  }));
}

test('department buckets match foldSalesMarginByDepartment', () => {
  const rawGroups = [
    { department: 'PRODUCE', kitchen: 0, sales_cents: 500, margin_cents: 0, cogs_cents: 0 },
    { department: 'PRODUCE', kitchen: 1, sales_cents: 300, margin_cents: 0, cogs_cents: 0 },
    { department: 'CUSTOM_REF', kitchen: 0, sales_cents: 200, margin_cents: 0, cogs_cents: 0 },
    { department: '', kitchen: 0, sales_cents: 100, margin_cents: 0, cogs_cents: 0 },
  ];
  const netRows: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'p1',
      productName: 'Apples',
      unitType: 'UNIT',
      salesCents: 500,
      units: 5,
    },
    {
      department: 'PRODUCE',
      kitchen: 1,
      productId: 'p2',
      productName: 'Salad',
      unitType: 'UNIT',
      salesCents: 300,
      units: 3,
    },
    {
      department: 'CUSTOM_REF',
      kitchen: 0,
      productId: 'p3',
      productName: 'Special',
      unitType: 'UNIT',
      salesCents: 200,
      units: 2,
    },
    {
      department: '',
      kitchen: 0,
      productId: 'p4',
      productName: 'Misc',
      unitType: 'UNIT',
      salesCents: 100,
      units: 1,
    },
  ];

  const folded = foldedDepartmentSales(rawGroups, names);
  const breakdown = buildNetSalesBreakdown(netRows, names);

  assert.equal(folded.length, breakdown.departments.length);
  for (const foldRow of folded) {
    const match = breakdown.departments.find((d) => d.id === foldRow.id);
    assert.ok(match, `missing department ${foldRow.id}`);
    assert.equal(match.label, foldRow.label);
    assert.equal(match.sales, foldRow.sales);
  }
});

test('departments sorted by sales desc then label', () => {
  const rows: NetSalesRawRow[] = [
    {
      department: 'BAKERY',
      kitchen: 0,
      productId: 'b',
      productName: 'Bread',
      unitType: 'LOAF',
      salesCents: 100,
      units: 1,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'a',
      productName: 'Zebra fruit',
      unitType: 'UNIT',
      salesCents: 100,
      units: 1,
    },
    {
      department: 'DAIRY',
      kitchen: 0,
      productId: 'c',
      productName: 'Milk',
      unitType: 'LITER',
      salesCents: 300,
      units: 2,
    },
  ];
  const { departments } = buildNetSalesBreakdown(rows);
  assert.equal(departments.length, 3);
  assert.equal(departments[0]?.sales, 3);
  assert.equal(departments[1]?.sales, 1);
  assert.equal(departments[2]?.sales, 1);
  assert.ok(
    departments[1]!.label.localeCompare(departments[2]!.label, 'en', { sensitivity: 'base' }) <= 0
  );
});

test('items sorted by sales, units, name, productId', () => {
  const rows: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'z-id',
      productName: 'Zeta',
      unitType: 'UNIT',
      salesCents: 50,
      units: 10,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'a-id',
      productName: 'Alpha',
      unitType: 'UNIT',
      salesCents: 50,
      units: 10,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'm-id',
      productName: 'Mid',
      unitType: 'UNIT',
      salesCents: 50,
      units: 5,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'h-id',
      productName: 'High',
      unitType: 'UNIT',
      salesCents: 99,
      units: 1,
    },
  ];
  const items = buildNetSalesBreakdown(rows).departments[0]?.items ?? [];
  assert.deepEqual(
    items.map((i) => i.productId),
    ['h-id', 'a-id', 'z-id', 'm-id']
  );
});

test('same product in retail and kitchen appears under both buckets', () => {
  const rows: NetSalesRawRow[] = [
    {
      department: 'DELI',
      kitchen: 0,
      productId: 'same',
      productName: 'Sandwich',
      unitType: 'UNIT',
      salesCents: 400,
      units: 2,
    },
    {
      department: 'DELI',
      kitchen: 1,
      productId: 'same',
      productName: 'Sandwich',
      unitType: 'UNIT',
      salesCents: 600,
      units: 3,
    },
  ];
  const { departments, totalSales } = buildNetSalesBreakdown(rows);
  assert.equal(departments.length, 2);
  const retail = departments.find((d) => d.id !== 'kitchen');
  const kitchen = departments.find((d) => d.id === 'kitchen');
  assert.ok(retail);
  assert.ok(kitchen);
  assert.equal(retail.items[0]?.productId, 'same');
  assert.equal(kitchen.items[0]?.productId, 'same');
  assert.equal(totalSales, 10);
});

test('exact reconciliation in cents', () => {
  const rows: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'b',
      productName: 'B',
      unitType: 'UNIT',
      salesCents: 33,
      units: 1,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'c',
      productName: 'C',
      unitType: 'UNIT',
      salesCents: 33,
      units: 1,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'd',
      productName: 'D',
      unitType: 'UNIT',
      salesCents: 33,
      units: 1,
    },
  ];
  const inputCents = rows.reduce((sum, row) => sum + row.salesCents, 0);
  const breakdown = buildNetSalesBreakdown(rows);
  const deptSum = breakdown.departments.reduce((s, d) => s + d.sales, 0);
  const itemSum = breakdown.departments.flatMap((d) => d.items).reduce((s, i) => s + i.sales, 0);
  assert.equal(breakdown.totalSales, fromCents(inputCents));
  assert.equal(deptSum, breakdown.totalSales);
  assert.equal(itemSum, breakdown.totalSales);
  assert.equal(breakdown.totalSales, 0.99);
});

test('drops zero rows and treats non-finite as zero', () => {
  assert.deepEqual(buildNetSalesBreakdown([]), { totalSales: 0, departments: [] });
  const rows: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'x',
      productName: 'X',
      unitType: 'UNIT',
      salesCents: 0,
      units: 0,
    },
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: 'y',
      productName: 'Y',
      unitType: 'UNIT',
      salesCents: Number.NaN,
      units: Number.NaN,
    },
  ];
  const breakdown = buildNetSalesBreakdown(rows);
  assert.equal(breakdown.departments.length, 0);
  assert.equal(breakdown.totalSales, 0);
});

test('unmapped product fallback', () => {
  const rows: NetSalesRawRow[] = [
    {
      department: 'PRODUCE',
      kitchen: 0,
      productId: null,
      productName: null,
      unitType: null,
      salesCents: 250,
      units: 2,
    },
  ];
  const breakdown = buildNetSalesBreakdown(rows);
  const item = breakdown.departments[0]?.items[0];
  assert.equal(item?.productId, 'unmapped');
  assert.equal(item?.name, 'Unmapped POS sales');
  assert.equal(breakdown.totalSales, 2.5);
});

test('formatNetSalesUnits', () => {
  assert.equal(formatNetSalesUnits(12, 'UNIT'), '12');
  assert.equal(formatNetSalesUnits(3.5, 'KG'), '3.5 kg');
  assert.equal(formatNetSalesUnits(0.25, 'LBS'), '0.25 lb');
  assert.equal(formatNetSalesUnits(1.2345, 'LITER'), '1.23 L');
  assert.equal(formatNetSalesUnits(2, 'BUNCH'), '2');
  assert.equal(formatNetSalesUnits(4, null), '4');
});

test('readNetSalesBreakdown defensive parsing', () => {
  assert.equal(readNetSalesBreakdown(undefined), undefined);
  assert.equal(readNetSalesBreakdown(null), null);
  assert.equal(readNetSalesBreakdown({ nope: true }), null);
  const valid = {
    totalSales: 10,
    departments: [
      {
        id: 'produce',
        label: 'Produce',
        sales: 10,
        items: [
          {
            productId: 'p1',
            name: 'Apple',
            unitType: 'UNIT',
            units: 2,
            sales: 10,
          },
          { productId: '', name: 'bad', units: 1, sales: 1 },
        ],
      },
      { id: '', label: 'bad', sales: 1, items: [] },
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