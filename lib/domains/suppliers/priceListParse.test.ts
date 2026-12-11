import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  parsePriceListCsv,
  parsePriceListUpload,
  parsePriceListXlsx,
  PRICE_LIST_TEMPLATE_CSV,
} from '@/lib/domains/suppliers/priceListParse';

test('parsePriceListCsv reads headered rows', () => {
  const rows = parsePriceListCsv(PRICE_LIST_TEMPLATE_CSV);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawName, 'Example tomatoes');
  assert.equal(rows[0]?.unitCost, 24.99);
});

test('parsePriceListCsv flags bad unit cost', () => {
  const rows = parsePriceListCsv(
    'Supplier SKU,Product name,Pack,Unit cost,Unit\nSKU1,,case,oops,units\n'
  );
  assert.equal(rows[0]?.error, 'Missing product name');
});

test('parsePriceListUpload matches main CSV behaviour', () => {
  const csv = `Supplier SKU,Product name,Pack,Unit cost,Unit\nSKU-22,Tomatoes,12ct,24.99,units\n`;
  const uploaded = parsePriceListUpload({ fileName: 'vendor.csv', csvText: csv });
  const direct = parsePriceListCsv(csv);
  assert.deepEqual(uploaded.rows, direct);
  assert.equal(uploaded.byteLength, Buffer.byteLength(csv, 'utf8'));
  assert.equal(uploaded.rows[0]?.unitCost, 24.99);
  assert.equal(uploaded.rows[0]?.error, undefined);
});

test('parsePriceListXlsx parses first sheet', () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Supplier SKU', 'Product name', 'Pack', 'Unit cost', 'Unit'],
    ['A', 'Apple', '1', '2.5', 'units'],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const rows = parsePriceListXlsx(buffer);
  assert.equal(rows[0]?.rawName, 'Apple');
  assert.equal(rows[0]?.unitCost, 2.5);
});