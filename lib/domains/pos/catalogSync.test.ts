import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { planPosCatalogItemSync } from '@/lib/domains/pos/catalogSync';
import type { PosCatalogItem } from '@/lib/domains/pos/adapter';
import { readSquareVariationCatalogFields } from '@/lib/domains/pos/square/catalogVariation';

describe('readSquareVariationCatalogFields', () => {
  test('reads nested item_variation_data with price in cents', () => {
    const fields = readSquareVariationCatalogFields({
      sku: 'OLD',
      upc: 'OLD-UPC',
      item_variation_data: {
        sku: ' SKU-1 ',
        upc: ' 0123 ',
        price_money: { amount: 499, currency: 'CAD' },
      },
    });
    assert.equal(fields.sku, 'SKU-1');
    assert.equal(fields.barcode, '0123');
    assert.equal(fields.retailPrice, 4.99);
  });

  test('falls back to top-level sku and upc', () => {
    const fields = readSquareVariationCatalogFields({ sku: 'TOP', upc: '777' });
    assert.equal(fields.sku, 'TOP');
    assert.equal(fields.barcode, '777');
    assert.equal(fields.retailPrice, null);
  });
});

function product(
  id: string,
  name: string,
  barcode: string | null = null,
  retailPrice: number | null = null
) {
  return {
    id,
    name,
    barcode,
    retailPrice,
    regularRetailPrice: retailPrice,
  };
}

describe('planPosCatalogItemSync', () => {
  test('matches existing pos_item_matches link first', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-1',
      name: 'Apples',
      sku: '999',
      barcode: '4011',
    };
    const productsById = new Map([['p1', product('p1', 'Gala Apples', null, null)]]);
    const barcodeIndex = new Map<string, string>();
    const nameIndex = new Map<string, string>();
    const matchByExternal = new Map([
      ['ext-1', { externalItemId: 'ext-1', productId: 'p1', externalName: 'Apples' }],
    ]);
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal,
      productsById,
      barcodeIndex,
      barcodeReservedIndex: barcodeIndex,
      nameIndex,
    });
    assert.equal(plan.kind, 'link');
    if (plan.kind === 'link') assert.equal(plan.productId, 'p1');
  });

  test('matches barcode before case-insensitive name', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-2',
      name: 'Bananas',
      sku: null,
      barcode: '4011',
    };
    const productsById = new Map([
      ['p-bar', product('p-bar', 'PLU 4011', '4011')],
      ['p-name', product('p-name', 'bananas')],
    ]);
    const barcodeIndex = new Map([['4011', 'p-bar']]);
    const nameIndex = new Map([['bananas', 'p-name']]);
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal: new Map(),
      productsById,
      barcodeIndex,
      barcodeReservedIndex: barcodeIndex,
      nameIndex,
    });
    assert.equal(plan.kind, 'link');
    if (plan.kind === 'link') assert.equal(plan.productId, 'p-bar');
  });

  test('links by barcode even when POS name differs from catalog', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-3',
      name: 'Register label',
      sku: '555',
      barcode: '555',
    };
    const productsById = new Map([['owner', product('owner', 'Other', '555')]]);
    const barcodeIndex = new Map([['555', 'owner']]);
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal: new Map(),
      productsById,
      barcodeIndex,
      barcodeReservedIndex: barcodeIndex,
      nameIndex: new Map(),
    });
    assert.equal(plan.kind, 'link');
    if (plan.kind === 'link') assert.equal(plan.productId, 'owner');
  });

  test('create omits barcode reserved by an inactive catalog row', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-inactive',
      name: 'Fresh POS SKU',
      sku: '888',
      barcode: '888',
    };
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal: new Map(),
      productsById: new Map(),
      barcodeIndex: new Map(),
      barcodeReservedIndex: new Map([['888', 'inactive-id']]),
      nameIndex: new Map(),
    });
    assert.equal(plan.kind, 'create');
    if (plan.kind === 'create') assert.equal(plan.barcode, null);
  });

  test('exact catalog name alone does not auto-link (needs review)', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-name-only',
      name: 'English Cucumber Large',
      sku: null,
      barcode: null,
    };
    const productsById = new Map([
      ['p-name', product('p-name', 'english cucumber large')],
    ]);
    const nameIndex = new Map([['english cucumber large', 'p-name']]);
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal: new Map(),
      productsById,
      barcodeIndex: new Map(),
      barcodeReservedIndex: new Map(),
      nameIndex,
    });
    assert.equal(plan.kind, 'create');
  });

  test('creates new catalog row when no match signals exist', () => {
    const item: PosCatalogItem = {
      externalItemId: 'ext-4',
      name: 'New POS Item',
      sku: null,
      barcode: null,
      retailPrice: 6.5,
    };
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal: new Map(),
      productsById: new Map(),
      barcodeIndex: new Map(),
      barcodeReservedIndex: new Map(),
      nameIndex: new Map(),
    });
    assert.equal(plan.kind, 'create');
    if (plan.kind === 'create') {
      assert.equal(plan.barcode, null);
      assert.equal(plan.retailPrice, 6.5);
    }
  });
});