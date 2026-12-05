import assert from 'node:assert/strict';
import test from 'node:test';
import {
  draftLinePostingCatalog,
  draftLineReceivingFields,
} from '@/lib/domains/receiving/draftLineReceivingFields';
import type { DraftLineForReceiving } from '@/lib/domains/receiving/draftLineReceivingFields';
import {
  assertCommitLinesProductResolved,
  lineNeedsCatalogResolution,
} from '@/lib/domains/receiving/invoiceLineReview';

const baseLine = (over: Partial<DraftLineForReceiving>): DraftLineForReceiving => ({
  product_id: '',
  quantity: 6,
  unit_cost: 4.5,
  case_pack_size: 12,
  quantity_kind: 'units',
  line_name: 'Avocados 36 ct',
  ...over,
});

test('unit quantity_kind uses pack 1 so sellable units are not multiplied by case pack', () => {
  const fields = draftLineReceivingFields(baseLine({ quantity: 6, quantity_kind: 'units' }));
  assert.equal(fields.packSize, 1);
  assert.equal(fields.casesReceived, 6);
  assert.equal(fields.catalogCreateNew, false);
  assert.equal(fields.unresolved, true);
});

test('a bag line keeps the printed pack when quantity kind is inferred', () => {
  const fields = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: '10LB CANDY CANE BEETS',
    quantity: 1,
    unit: 'BAG',
    unit_cost: 14,
    case_pack_size: 10,
  });
  assert.equal(fields.packSize, 10);
  assert.equal(fields.casesReceived, 1);
  assert.equal(fields.caseCost, 14);
  assert.equal(fields.catalogCreateNew, true);
});

test('an explicit unit kind still posts one-for-one when a pack is printed', () => {
  const fields = draftLineReceivingFields(
    baseLine({ quantity: 1, quantity_kind: 'units', unit: 'BAG', case_pack_size: 10, unit_cost: 14 })
  );
  assert.equal(fields.packSize, 1);
});

test('cases quantity_kind keeps invoice case pack for ledger math', () => {
  const fields = draftLineReceivingFields(
    baseLine({ quantity: 2, quantity_kind: 'cases', case_pack_size: 12 })
  );
  assert.equal(fields.packSize, 12);
  assert.equal(fields.casesReceived, 2);
});

test('unmatched lines without create_new stay unresolved and do not auto-create', () => {
  const fields = draftLineReceivingFields(baseLine({ product_id: '' }));
  assert.equal(fields.catalogCreateNew, false);
  assert.equal(fields.productId, undefined);
  assert.equal(fields.unresolved, true);
  assert.equal(lineNeedsCatalogResolution({ product_id: '' }), true);
  assert.equal(lineNeedsCatalogResolution({ product_id: '', create_new: false }), true);
  assert.throws(() => assertCommitLinesProductResolved([baseLine({ product_id: '' })]), /catalog/);
  assert.throws(
    () => assertCommitLinesProductResolved([baseLine({ product_id: '', create_new: false })]),
    /catalog/
  );
});

test('posting catalog blocks unmatched lines unless create_new is explicit', () => {
  const implicit = draftLinePostingCatalog(baseLine({ product_id: '' }));
  assert.equal(implicit.catalogCreateNew, false);
  assert.equal(implicit.productId, undefined);
  assert.equal(implicit.blocked, true);
  const refused = draftLinePostingCatalog(baseLine({ product_id: '', create_new: false }));
  assert.equal(refused.catalogCreateNew, false);
  assert.equal(refused.blocked, true);
});

test('explicit create_new creates a new SKU', () => {
  const fields = draftLineReceivingFields(baseLine({ create_new: true, product_id: '' }));
  assert.equal(fields.catalogCreateNew, true);
  assert.equal(fields.productId, undefined);
  assert.equal(fields.unresolved, false);
  assert.doesNotThrow(() =>
    assertCommitLinesProductResolved([baseLine({ create_new: true, product_id: '' })])
  );
});

test('matched catalog lines keep product id and do not force create', () => {
  const fields = draftLineReceivingFields(
    baseLine({ product_id: 'sku-avocados', create_new: false })
  );
  assert.equal(fields.catalogCreateNew, false);
  assert.equal(fields.productId, 'sku-avocados');
  assert.equal(fields.unresolved, false);
});