import assert from 'node:assert/strict';
import test from 'node:test';
import { Department } from '@prisma/client';
import { evaluatePosCatalogBulkCreateItem } from '@/lib/domains/pos/catalogBulkCreate';
import type { PosCatalogItem } from '@/lib/domains/pos/adapter';

function emptyIndexes() {
  return {
    productsById: new Map(),
    barcodeIndex: new Map<string, string>(),
    barcodeReservedIndex: new Map<string, string>(),
    nameIndex: new Map<string, string>(),
    catalogNames: [] as { id: string; name: string }[],
    matchByExternal: new Map(),
  };
}

function item(overrides: Partial<PosCatalogItem> & Pick<PosCatalogItem, 'externalItemId' | 'name'>): PosCatalogItem {
  return {
    sku: null,
    barcode: null,
    ...overrides,
  };
}

test('import_all makes named unlinked items eligible with department mapping', () => {
  const ctx = emptyIndexes();
  const evaluation = evaluatePosCatalogBulkCreateItem({
    ...ctx,
    mode: 'import_all',
    fallbackDepartment: Department.UNCATEGORIZED,
    item: item({ externalItemId: 'e1', name: 'Apples', categoryName: 'Produce' }),
  });
  assert.equal(evaluation.kind, 'eligible');
  if (evaluation.kind === 'eligible') {
    assert.equal(evaluation.department, Department.PRODUCE);
    assert.equal(evaluation.departmentFromCategory, true);
  }
});

test('skips linked and auto-link barcode matches', () => {
  const ctx = emptyIndexes();
  ctx.matchByExternal.set('linked', { externalItemId: 'linked', productId: 'p1', externalName: 'X' });
  ctx.productsById.set('p1', {
    id: 'p1',
    name: 'Linked',
    barcode: null,
    retailPrice: 1,
    regularRetailPrice: 1,
  });
  assert.equal(
    evaluatePosCatalogBulkCreateItem({
      ...ctx,
      mode: 'import_all',
      fallbackDepartment: Department.UNCATEGORIZED,
      item: item({ externalItemId: 'linked', name: 'Linked POS' }),
    }).kind,
    'skippedLinked'
  );

  ctx.barcodeIndex.set('BC99', 'p2');
  ctx.productsById.set('p2', {
    id: 'p2',
    name: 'Existing',
    barcode: 'BC99',
    retailPrice: 2,
    regularRetailPrice: 2,
  });
  assert.equal(
    evaluatePosCatalogBulkCreateItem({
      ...ctx,
      mode: 'import_all',
      fallbackDepartment: Department.UNCATEGORIZED,
      item: item({ externalItemId: 'e2', name: 'POS item', barcode: 'BC99' }),
    }).kind,
    'skippedAutoLink'
  );
});

test('create_unmatched skips suggested names import_all does not', () => {
  const ctx = emptyIndexes();
  ctx.catalogNames = [{ id: 'p1', name: 'Organic Gala Apples' }];
  const posItem = item({ externalItemId: 'e3', name: 'Gala Apples Organic' });
  assert.equal(
    evaluatePosCatalogBulkCreateItem({
      ...ctx,
      mode: 'create_unmatched',
      fallbackDepartment: Department.UNCATEGORIZED,
      item: posItem,
    }).kind,
    'skippedSuggested'
  );
  assert.equal(
    evaluatePosCatalogBulkCreateItem({
      ...ctx,
      mode: 'import_all',
      fallbackDepartment: Department.UNCATEGORIZED,
      item: posItem,
    }).kind,
    'eligible'
  );
});

test('reserved barcode yields eligible row with null barcode and conflict flag', () => {
  const ctx = emptyIndexes();
  ctx.barcodeReservedIndex.set('TAKEN', 'inactive-1');
  const evaluation = evaluatePosCatalogBulkCreateItem({
    ...ctx,
    mode: 'import_all',
    fallbackDepartment: Department.UNCATEGORIZED,
    item: item({ externalItemId: 'e4', name: 'New SKU', barcode: 'TAKEN', retailPrice: 0 }),
  });
  assert.equal(evaluation.kind, 'eligible');
  if (evaluation.kind === 'eligible') {
    assert.equal(evaluation.barcode, null);
    assert.equal(evaluation.retailPrice, null);
    assert.equal(evaluation.barcodeConflict, true);
    assert.equal(evaluation.departmentFromCategory, false);
    assert.equal(evaluation.department, Department.UNCATEGORIZED);
  }
});

test('empty name is skipped', () => {
  const ctx = emptyIndexes();
  assert.equal(
    evaluatePosCatalogBulkCreateItem({
      ...ctx,
      mode: 'import_all',
      fallbackDepartment: Department.UNCATEGORIZED,
      item: item({ externalItemId: 'e5', name: '   ' }),
    }).kind,
    'skippedNoName'
  );
});