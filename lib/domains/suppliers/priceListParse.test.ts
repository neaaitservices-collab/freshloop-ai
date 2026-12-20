import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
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

test('parsePriceListUpload matches main CSV behaviour', async () => {
  const csv = `Supplier SKU,Product name,Pack,Unit cost,Unit\nSKU-22,Tomatoes,12ct,24.99,units\n`;
  const uploaded = await parsePriceListUpload({ fileName: 'vendor.csv', csvText: csv });
  const direct = parsePriceListCsv(csv);
  assert.deepEqual(uploaded.rows, direct);
  assert.equal(uploaded.byteLength, Buffer.byteLength(csv, 'utf8'));
  assert.equal(uploaded.rows[0]?.unitCost, 24.99);
  assert.equal(uploaded.rows[0]?.error, undefined);
});

test('parsePriceListXlsx parses first sheet', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Sheet1');
  sheet.addRow(['Supplier SKU', 'Product name', 'Pack', 'Unit cost', 'Unit']);
  sheet.addRow(['A', 'Apple', '1', '2.5', 'units']);
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  const rows = await parsePriceListXlsx(buffer);
  assert.equal(rows[0]?.rawName, 'Apple');
  assert.equal(rows[0]?.unitCost, 2.5);
});