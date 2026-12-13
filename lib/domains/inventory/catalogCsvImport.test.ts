import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Department, UnitType } from '@prisma/client';
import {
  mapCatalogCsvHeaders,
  parseCatalogCsvRows,
  planCatalogCsvImport,
} from '@/lib/domains/inventory/catalogCsvImport';

describe('catalog CSV import', () => {
  test('normalizes header aliases', () => {
    const index = mapCatalogCsvHeaders(['Item Name', 'UPC', 'Price', 'Unit']);
    assert.equal(index.name, 0);
    assert.equal(index.barcode, 1);
    assert.equal(index.retailPrice, 2);
    assert.equal(index.unitType, 3);
  });

  test('parses rows with trimmed barcode and price', () => {
    const csv = `Product,SKU,Department,Retail Price,Unit Type
Organic Kale, 2201 ,Produce,$3.50,each
`;
    const rows = parseCatalogCsvRows(csv);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.name, 'Organic Kale');
    assert.equal(rows[0]!.barcode, '2201');
    assert.equal(rows[0]!.department, Department.PRODUCE);
    assert.equal(rows[0]!.retailPrice, 3.5);
    assert.equal(rows[0]!.unitType, UnitType.UNIT);
  });

  test('flags duplicate barcodes within the upload', () => {
    const csv = `Name,Barcode
Apple,111
Pear,111
`;
    const rows = parseCatalogCsvRows(csv);
    const catalog = {
      byBarcode: new Map<string, string>(),
      byName: new Map<string, string>(),
      products: new Map(),
    };
    const plan = planCatalogCsvImport({ rows, catalog });
    assert.equal(plan.skipped, 1);
    assert.equal(plan.conflicts.length, 1);
    assert.match(plan.conflicts[0]!.reason, /Duplicate barcode/);
  });

  test('does not treat department fallback as an update on existing rows', () => {
    const rows = parseCatalogCsvRows(`Name\nGreek Yogurt\n`);
    const catalog = {
      byBarcode: new Map<string, string>(),
      byName: new Map([['greek yogurt', 'dairy-id']]),
      products: new Map([
        [
          'dairy-id',
          {
            id: 'dairy-id',
            name: 'Greek Yogurt',
            barcode: '2200',
            retailPrice: 5.99,
            department: Department.DAIRY,
          },
        ],
      ]),
    };
    const plan = planCatalogCsvImport({ rows, catalog });
    assert.equal(plan.updated, 0);
    assert.equal(plan.skipped, 1);
    assert.equal(rows[0]!.department, Department.PRODUCE);
    assert.equal(plan.plans[0]!.action, 'skip');
  });

  test('matches existing catalog row by barcode for updates', () => {
    const rows = parseCatalogCsvRows(`Name,Barcode,Retail Price\nNew Item,999,4.25\n`);
    const catalog = {
      byBarcode: new Map([['999', 'existing-id']]),
      byName: new Map<string, string>(),
      products: new Map([
        [
          'existing-id',
          {
            id: 'existing-id',
            name: 'Existing',
            barcode: '999',
            retailPrice: null,
            department: Department.PRODUCE,
          },
        ],
      ]),
    };
    const plan = planCatalogCsvImport({ rows, catalog });
    assert.equal(plan.created, 0);
    assert.equal(plan.updated, 1);
    assert.equal(plan.plans[0]!.action, 'update');
  });
});