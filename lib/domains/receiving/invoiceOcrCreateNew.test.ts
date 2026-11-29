import assert from 'node:assert/strict';
import test from 'node:test';
import { draftLineReceivingFields } from '@/lib/domains/receiving/draftLineReceivingFields';
import type { DraftLineForReceiving } from '@/lib/domains/receiving/draftLineReceivingFields';

const baseLine = (over: Partial<DraftLineForReceiving>): DraftLineForReceiving => ({
  product_id: '',
  quantity: 6,
  unit_cost: 4.5,
  case_pack_size: 12,
  quantity_kind: 'units',
  ...over,
});

test('unit quantity_kind uses pack 1 so sellable units are not multiplied by case pack', () => {
  const fields = draftLineReceivingFields(baseLine({ quantity: 6, quantity_kind: 'units' }));
  assert.equal(fields.packSize, 1);
  assert.equal(fields.casesReceived, 6);
});

test('cases quantity_kind keeps invoice case pack for ledger math', () => {
  const fields = draftLineReceivingFields(
    baseLine({ quantity: 2, quantity_kind: 'cases', case_pack_size: 12 })
  );
  assert.equal(fields.packSize, 12);
  assert.equal(fields.casesReceived, 2);
});

test('unmatched OCR lines default to catalogCreateNew without a product id', () => {
  const fields = draftLineReceivingFields(baseLine({ product_id: '' }));
  assert.equal(fields.catalogCreateNew, true);
  assert.equal(fields.productId, undefined);
});

test('explicit create_new forces a new SKU even when a product id was cleared on the draft', () => {
  const fields = draftLineReceivingFields(baseLine({ create_new: true, product_id: '' }));
  assert.equal(fields.catalogCreateNew, true);
  assert.equal(fields.productId, undefined);
});

test('matched catalog lines keep product id and do not force create', () => {
  const fields = draftLineReceivingFields(
    baseLine({ product_id: 'sku-kale', create_new: false })
  );
  assert.equal(fields.catalogCreateNew, false);
  assert.equal(fields.productId, 'sku-kale');
});