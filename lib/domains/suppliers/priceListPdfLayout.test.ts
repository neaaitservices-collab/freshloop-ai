import assert from 'node:assert/strict';
import test from 'node:test';
import { matchPriceListRow } from '@/lib/domains/suppliers/priceListMatch';
import {
  parsePriceListPdfLayout,
  PRICE_LIST_LAYOUT_DEFAULT_UNIT,
  type PriceListPdfLayoutItem,
  type PriceListPdfLayoutPage,
} from '@/lib/domains/suppliers/priceListPdfLayout';

function item(str: string, x: number, y: number, width = Math.max(8, str.length * 5.5)): PriceListPdfLayoutItem {
  return { str, transform: [1, 0, 0, 1, x, y], width };
}

function page(items: PriceListPdfLayoutItem[]): PriceListPdfLayoutPage {
  return { items, width: 612, height: 1008 };
}

/**
 * Positioned text taken from the Tony Deodato fruit/veg price sheets.
 * Columns sit side by side, so a row-wise join would glue unrelated items.
 */
const FRUIT_SHEET_ITEMS: PriceListPdfLayoutItem[] = [
  item('APPLES', 5, 940, 37),
  item('Macs', 148, 940, 22),
  item('88', 198, 939, 10),
  item('72', 377, 939, 10),
  item('Shred Lettuce 1/4', 463, 939, 74),
  item('4x5', 549, 939, 15),
  item('35.75', 583, 939, 23),
  item('140', 195, 925, 16),
  item('34.00', 224, 925, 23),
  item('Juicing', 332, 925, 29),
  item('88', 377, 925, 10),
  item('Shred Lettuce 1/8', 463, 925, 74),
  item('4x5', 549, 925, 15),
  item('35.75', 583, 925, 23),
  item('12x3', 193, 911, 20),
  item('39.00', 224, 911, 23),
  item('BERRIES', 5, 667, 42),
  item('Blueberries', 129, 667, 47),
  item('12x1', 193, 667, 20),
  item('59.00', 224, 667, 23),
  item('PINEAPPLES', 251, 667, 58),
  item('Blackberries', 131, 652, 52),
  item('12x1', 193, 652, 20),
  item('44.75', 224, 652, 23),
  item('Golden Ripe', 251, 652, 52),
  item('6', 379, 652, 5),
  item('Raspberries', 133, 639, 50),
  item('12x1', 193, 639, 20),
  item('52.00', 224, 639, 23),
  item('7', 379, 639, 5),
  item('17.75', 416, 639, 23),
  item('CHERRIES', 5, 543, 49),
  item('18lb', 194, 543, 18),
  item('TANGERINES', 251, 543, 61),
  item('CHIVES', 502, 543, 35),
  item('16.00', 583, 543, 23),
  item('CHERRIES ONTARIO', 5, 529, 96),
  item('Murcott', 330, 529, 31),
  item('MINT', 514, 529, 23),
  item('33.00', 583, 529, 23),
  item('CLEMENTINES', 5, 516, 67),
  item('4LB', 194, 516, 17),
  item('WATERMELON', 251, 516, 68),
  item('ROSEMARY', 483, 516, 54),
  item('16.75', 583, 516, 23),
  item('CLEMENTINES', 5, 502, 67),
  item('10KG', 191, 502, 24),
  item('SIZE 8', 332, 502, 29),
  item('each', 372, 502, 20),
  item('THYME', 504, 502, 33),
  item('14.00', 583, 502, 23),
  item('CLEMENTINES', 5, 488, 67),
  item('15KG', 191, 488, 24),
  item('SIZE 6', 332, 488, 29),
  item('each', 372, 488, 20),
  item('17.45', 416, 488, 23),
  item('KIWI', 5, 228, 21),
  item('Flat', 155, 228, 15),
  item('29.50', 224, 228, 23),
  item('Empire', 442, 228, 30),
  item('113', 549, 228, 16),
  item('Bulk', 164, 215, 19),
  item('10kg', 193, 215, 20),
  item('47.00', 224, 215, 23),
  item('Golden Delicious', 442, 215, 71),
  item('100', 549, 215, 16),
  item('BASIL', 510, 557, 27),
  item('BAG', 547, 557, 20),
  item('14.00', 583, 557, 23),
  item('HONEYDEW', 5, 242, 55),
  item('5/6', 196, 242, 13),
  item('34.50', 224, 242, 23),
];

const VEG_SHEET_ITEMS: PriceListPdfLayoutItem[] = [
  item('CARROTS', 10, 706, 46),
  item('16x3lb', 317, 706, 27),
  item('27.50', 357, 706, 23),
  item('SQUASH', 384, 706, 39),
  item('24x2lb', 148, 692, 28),
  item('20.50', 192, 692, 23),
  item('Spanish', 271, 692, 34),
  item('50lb', 322, 692, 17),
  item('26.25', 357, 692, 23),
  item('Pepper/Acorn', 473, 692, 57),
  item('45.25', 578, 692, 23),
  item('KALE', 10, 338, 26),
  item('5lb', 324, 338, 13),
  item('2.90', 362, 338, 18),
  item('Hot House 15lb', 466, 338, 64),
  item('20', 545, 338, 10),
  item('90.00', 578, 338, 23),
  item('TOMATOES', 384, 557, 52),
  item('Grape', 504, 392, 26),
  item('12x1', 540, 392, 20),
  item('59.00', 578, 392, 23),
  item('YAMS', 384, 242, 26),
  item('39.00', 578, 242, 23),
  item('Jumbo', 536, 228, 28),
  item('24.25', 578, 228, 23),
  item('ANISE', 10, 939, 29),
  item('18', 157, 939, 10),
  item('74.00', 192, 939, 23),
  item('5lb', 295, 939, 12),
  item('#1', 325, 939, 11),
  item('15.85', 357, 939, 23),
  item('RAPINI', 384, 939, 31),
];

function findRow(
  rows: ReturnType<typeof parsePriceListPdfLayout>,
  predicate: (row: (typeof rows)[number]) => boolean
) {
  return rows.find(predicate);
}

test('multi-column price sheets keep cherries, tangerines, and chives on separate lines', () => {
  const rows = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const chives = findRow(rows, (row) => row.rawName === 'Chives');
  const mint = findRow(rows, (row) => row.rawName === 'Mint');
  const rosemary = findRow(rows, (row) => row.rawName === 'Rosemary');
  const thyme = findRow(rows, (row) => row.rawName === 'Thyme');
  assert.ok(chives);
  assert.equal(chives?.unitCost, 16);
  assert.ok(mint);
  assert.equal(mint?.unitCost, 33);
  assert.ok(rosemary);
  assert.equal(rosemary?.unitCost, 16.75);
  assert.ok(thyme);
  assert.equal(thyme?.unitCost, 14);
  assert.equal(
    rows.some((row) => /CHERRIES 18lb TANGERINES CHIVES/i.test(row.rawName)),
    false
  );
  assert.equal(
    rows.some((row) => /CLEMENTINES 10KG SIZE 8 each THYME/i.test(row.rawName)),
    false
  );
});

test('section headers become context instead of glued product names', () => {
  const rows = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const blueberries = findRow(rows, (row) => /blueberr/i.test(row.rawName));
  const macs = findRow(rows, (row) => /macs/i.test(row.rawName) && row.packDescription === '140');
  const kiwiBulk = findRow(rows, (row) => /kiwi/i.test(row.rawName) && /10kg/i.test(row.packDescription ?? ''));
  assert.equal(blueberries?.rawName, 'Blueberries');
  assert.equal(blueberries?.packDescription, '12x1');
  assert.equal(blueberries?.unitCost, 59);
  assert.equal(macs?.rawName, 'Apples Macs');
  assert.equal(macs?.unitCost, 34);
  assert.equal(kiwiBulk?.rawName, 'Kiwi');
  assert.equal(rows.some((row) => row.rawName === '12x3' || row.rawName === 'Bulk 10kg' || row.rawName === 'Cabana'), false);
});

test('pack and printed units are taken from the same column as the product', () => {
  const fruit = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const veg = parsePriceListPdfLayout([page(VEG_SHEET_ITEMS)]);
  const blueberries = findRow(fruit, (row) => row.rawName === 'Blueberries');
  const kiwi = findRow(fruit, (row) => row.rawName === 'Kiwi' && row.packDescription === 'Flat');
  const kiwiBulk = findRow(fruit, (row) => row.rawName === 'Kiwi' && /10kg/i.test(row.packDescription ?? ''));
  const basil = findRow(fruit, (row) => row.rawName === 'Basil');
  const watermelon = findRow(fruit, (row) => row.rawName === 'Watermelon');
  const carrots = findRow(veg, (row) => row.rawName === 'Carrots' && row.packDescription === '16x3lb');
  const kale = findRow(veg, (row) => row.rawName === 'Kale');
  const grape = findRow(veg, (row) => /grape/i.test(row.rawName) && row.packDescription === '12x1');
  assert.equal(blueberries?.packDescription, '12x1');
  assert.equal(kiwi?.unit, 'flat');
  assert.equal(kiwiBulk?.unit, 'case');
  assert.equal(kiwiBulk?.packDescription, 'Bulk 10kg');
  assert.equal(basil?.unit, 'bag');
  assert.equal(watermelon?.unit, 'each');
  assert.equal(watermelon?.unitCost, 17.45);
  assert.equal(carrots?.unitCost, 27.5);
  assert.equal(kale?.unitCost, 2.9);
  assert.equal(kale?.packDescription, '5lb');
  assert.equal(grape?.packDescription, '12x1');
});

test('missing printed units fall back to case rather than units', () => {
  const rows = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const blueberries = findRow(rows, (row) => row.rawName === 'Blueberries');
  const honeydew = findRow(rows, (row) => row.rawName === 'Honeydew');
  const chives = findRow(rows, (row) => row.rawName === 'Chives');
  assert.equal(PRICE_LIST_LAYOUT_DEFAULT_UNIT, 'case');
  assert.equal(blueberries?.unit, 'case');
  assert.equal(honeydew?.unit, 'case');
  assert.equal(chives?.unit, 'case');
  assert.equal(rows.some((row) => row.unit === 'units'), false);
});

test('neighbouring column words never become the unit', () => {
  const rows = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const blueberries = findRow(rows, (row) => row.rawName === 'Blueberries');
  assert.equal(blueberries?.unit, 'case');
  assert.notEqual(blueberries?.unit, 'PINEAPPLES');
  assert.equal(
    rows.some((row) => /pineapple/i.test(row.unit)),
    false
  );
  const pineapples = findRow(rows, (row) => /pineapple/i.test(row.rawName));
  assert.equal(pineapples?.unitCost, 17.75);
  assert.equal(pineapples?.packDescription, '7');
});

test('layout parser keeps a printed units value', () => {
  const rows = parsePriceListPdfLayout([
    page([
      item('Apples', 10, 700, 40),
      item('units', 55, 700, 28),
      item('2.50', 90, 700, 24),
      item('Bananas', 320, 700, 48),
      item('units', 380, 700, 28),
      item('1.80', 500, 700, 24),
    ]),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.unit, 'units');
  assert.equal(rows[1]?.unit, 'units');
});

test('clean parsed names match catalog products the same way invoices do', () => {
  const rows = parsePriceListPdfLayout([page(FRUIT_SHEET_ITEMS)]);
  const blueberries = findRow(rows, (row) => row.rawName === 'Blueberries');
  assert.ok(blueberries);
  const hit = matchPriceListRow({
    row: blueberries!,
    links: [],
    catalog: [
      { id: 'p-blue', name: 'Blueberries', barcode: null },
      { id: 'p-chive', name: 'Chives', barcode: null },
    ],
  });
  assert.equal(hit.productId, 'p-blue');
  assert.equal(hit.matchSource, 'name');
});
