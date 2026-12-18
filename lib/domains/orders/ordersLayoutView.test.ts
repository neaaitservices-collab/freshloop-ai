import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  defaultOpenSupplier,
  filterGroupsByChip,
  filterGroupsBySearch,
  groupRowsBySupplier,
  summaryStrip,
  supplierChips,
  supplierRowPreview,
  type OrdersLayoutRow,
} from '@/lib/domains/orders/ordersLayoutView';

function row(
  id: string,
  name: string,
  supplier: string,
  lineCost: number,
  belowPar = true
): OrdersLayoutRow {
  return { id, name, supplier, lineCost, belowPar };
}

const buyList = [
  row('romaine', 'Romaine hearts', 'North Dock', 18.5),
  row('tomato', 'Roma tomatoes', 'North Dock', 12),
  row('kale', 'Kale', 'Valley Greens', 9.25, false),
  row('milk', 'Whole milk', 'Dairy Route', 6),
  row('cream', 'Cream', 'Dairy Route', 4.5),
];

test('rows from several suppliers group into one card each, in input order', () => {
  const groups = groupRowsBySupplier(buyList);
  assert.deepEqual(
    groups.map((group) => group.supplier),
    ['North Dock', 'Valley Greens', 'Dairy Route']
  );
  assert.equal(groups[0]?.itemCount, 2);
  assert.equal(groups[0]?.total, 30.5);
  assert.equal(groups[1]?.itemCount, 1);
  assert.equal(groups[1]?.total, 9.25);
  assert.equal(groups[2]?.itemCount, 2);
  assert.equal(groups[2]?.total, 10.5);
  assert.deepEqual(
    groups[0]?.rows.map((item) => item.id),
    ['romaine', 'tomato']
  );
});

test('summary strip counts below-par lines, cost, and suppliers from the rows', () => {
  const summary = summaryStrip(buyList);
  assert.equal(summary.belowPar, 4);
  assert.equal(summary.total, 50.25);
  assert.equal(summary.suppliers, 3);
});

test('chips start with All and the supplier count, then each supplier item count', () => {
  const groups = groupRowsBySupplier(buyList);
  const chips = supplierChips(groups);
  assert.deepEqual(
    chips.map((chip) => [chip.id, chip.count]),
    [
      ['all', 3],
      ['North Dock', 2],
      ['Valley Greens', 1],
      ['Dairy Route', 2],
    ]
  );
  assert.equal(chips[0]?.supplier, null);
  const selected = filterGroupsByChip(groups, 'Dairy Route');
  assert.deepEqual(
    selected.map((group) => group.supplier),
    ['Dairy Route']
  );
  assert.equal(filterGroupsByChip(groups, 'all').length, 3);
});

test('search filters by item name or supplier name, case-insensitive', () => {
  const groups = groupRowsBySupplier(buyList);
  const byItem = filterGroupsBySearch(groups, 'TOMATO');
  assert.equal(byItem.length, 1);
  assert.equal(byItem[0]?.supplier, 'North Dock');
  assert.deepEqual(
    byItem[0]?.rows.map((item) => item.id),
    ['tomato']
  );
  assert.equal(byItem[0]?.itemCount, 1);
  assert.equal(byItem[0]?.total, 12);

  const bySupplier = filterGroupsBySearch(groups, 'valley');
  assert.equal(bySupplier.length, 1);
  assert.equal(bySupplier[0]?.supplier, 'Valley Greens');
  assert.equal(bySupplier[0]?.rows.length, 1);

  assert.equal(filterGroupsBySearch(groups, '   ').length, 3);
  assert.equal(filterGroupsBySearch(groups, 'missing').length, 0);
});

test('the first visible supplier is open, and alert focus opens that supplier', () => {
  const groups = groupRowsBySupplier(buyList);
  assert.equal(defaultOpenSupplier(groups, null), 'North Dock');
  assert.equal(defaultOpenSupplier(groups, 'Dairy Route'), 'Dairy Route');
  assert.equal(defaultOpenSupplier(groups, 'Not listed'), 'North Dock');
  assert.equal(defaultOpenSupplier([], 'Dairy Route'), null);

  const visible = filterGroupsByChip(groups, 'Valley Greens');
  assert.equal(defaultOpenSupplier(visible, null), 'Valley Greens');
  assert.notEqual(defaultOpenSupplier(visible, null), 'North Dock');
});

test('a supplier with more than 3 items previews 3 and a show-more label', () => {
  const rows = [
    row('a', 'Apples', 'Dock', 1),
    row('b', 'Bananas', 'Dock', 1),
    row('c', 'Citrus', 'Dock', 1),
    row('d', 'Dates', 'Dock', 1),
    row('e', 'Endive', 'Dock', 1),
  ];
  const preview = supplierRowPreview(rows, false);
  assert.deepEqual(
    preview.visible.map((item) => item.id),
    ['a', 'b', 'c']
  );
  assert.equal(preview.moreLabel, 'Show 2 more items');

  const expanded = supplierRowPreview(rows, true);
  assert.equal(expanded.visible.length, 5);
  assert.equal(expanded.moreLabel, null);

  const short = supplierRowPreview(rows.slice(0, 3), false);
  assert.equal(short.visible.length, 3);
  assert.equal(short.moreLabel, null);
});

test('orders phone layout names the review actions and does not hardcode sample suppliers', () => {
  const ui = [
    'components/features/orders/BuyList.tsx',
    'components/features/orders/OrdersCompactHeader.tsx',
    'components/features/orders/OrdersSupplierChips.tsx',
    'components/features/orders/OrdersSupplierCard.tsx',
    'components/features/orders/OrderRowMenu.tsx',
  ]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  assert.match(ui, /Review & send PO/);
  assert.match(ui, /PO history/);
  assert.match(ui, /\bPDF\b/);
  assert.equal(ui.includes('FreshPoint'), false);
  assert.equal(ui.includes('Local Farms'), false);

  const buyListSource = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(buyListSource, /rowsForOrderAlert/);
  assert.match(buyListSource, /draftsForSuppliers/);
  assert.match(buyListSource, /Boolean\(alertFocus\)/);
  assert.match(buyListSource, /fetch\('\/api\/admin\/suppliers'/);
  assert.match(buyListSource, /Print order PDF/);
  assert.match(buyListSource, /window\.print\(\)/);
  assert.match(buyListSource, /openDrafts\(/);
  assert.match(buyListSource, /approveRows\(/);
  assert.match(buyListSource, /approveAllForecasted/);
  assert.match(buyListSource, /saveSupplier/);
  assert.match(buyListSource, /On the order/);
  assert.match(buyListSource, /Draft email/);
  assert.match(buyListSource, /Approve group/);
  assert.match(buyListSource, /Search item or supplier/);
});
