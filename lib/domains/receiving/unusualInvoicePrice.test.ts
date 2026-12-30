import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isUnusualInvoicePrice,
  isWeighedUnit,
  KG_TO_LB,
  usualCost,
} from '@/lib/domains/receiving/unusualInvoicePrice';

test('weighed detection accepts LB, LBS, and KG in any case', () => {
  assert.equal(isWeighedUnit('LB'), true);
  assert.equal(isWeighedUnit('lbs'), true);
  assert.equal(isWeighedUnit('Kg'), true);
  assert.equal(isWeighedUnit(' kg '), true);
  assert.equal(isWeighedUnit('lb.'), true);
  assert.equal(isWeighedUnit('LBS.'), true);
  assert.equal(isWeighedUnit('CASE'), false);
  assert.equal(isWeighedUnit('units'), false);
  assert.equal(isWeighedUnit(''), false);
  assert.equal(isWeighedUnit(null), false);
});

test('10 lb bag at $14 converts to $1.40 per lb', () => {
  const pick = usualCost({
    invoiceUnitCost: 1.4,
    invoiceUnit: 'LB',
    product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: 'lb' },
  });
  assert.ok(pick);
  assert.equal(pick.usual, 1.4);
  assert.equal(pick.basis, 'per lb');
  assert.equal(pick.source, 'product');
});

test('kg pack converts to per lb with 2.20462', () => {
  const pick = usualCost({
    invoiceUnitCost: 1,
    invoiceUnit: 'lb',
    product: { receiveCaseCost: KG_TO_LB, receivePackSize: 1, packMeasureUnit: 'kg' },
  });
  assert.ok(pick);
  assert.equal(Number(pick.usual.toFixed(4)), 1);
  assert.equal(pick.basis, 'per lb');
  assert.equal(pick.source, 'product');
});

test('$1.98/lb vs $1.40/lb is flagged at +41%', () => {
  const flagged = isUnusualInvoicePrice({
    invoiceUnitCost: 1.98,
    invoiceUnit: 'LBS',
    product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: 'lb' },
  });
  assert.ok(flagged);
  assert.equal(flagged.usual, 1.4);
  assert.equal(flagged.invoice, 1.98);
  assert.equal(flagged.basis, 'per lb');
  assert.equal(flagged.pctChange, 41.4);
});

test('weighed line skips a product whose pack is not weight-based', () => {
  const pick = usualCost({
    invoiceUnitCost: 1.98,
    invoiceUnit: 'LB',
    product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: 'each' },
    priceListLine: { unitCost: 1.4, unit: 'lb' },
  });
  assert.ok(pick);
  assert.equal(pick.source, 'price_list');
  assert.equal(pick.usual, 1.4);
  assert.equal(pick.basis, 'per lb');
});

test('price-list fallback flags a create-new line', () => {
  const flagged = isUnusualInvoicePrice({
    invoiceUnitCost: 3,
    invoiceUnit: 'CASE',
    createNew: true,
    supplierCode: 'BE02Q',
    priceListLine: { unitCost: 2, unit: 'case' },
  });
  assert.ok(flagged);
  assert.equal(flagged.source, 'price_list');
  assert.equal(flagged.usual, 2);
  assert.equal(flagged.invoice, 3);
  assert.equal(flagged.basis, 'case');
  assert.equal(flagged.pctChange, 50);
});

test('last-invoice fallback is used when catalog and list have no usual cost', () => {
  const flagged = isUnusualInvoicePrice({
    invoiceUnitCost: 5,
    invoiceUnit: 'units',
    createNew: true,
    supplierCode: 'KALE',
    lastInvoiceLine: { unitCost: 4, unit: 'units' },
  });
  assert.ok(flagged);
  assert.equal(flagged.source, 'last_invoice');
  assert.equal(flagged.usual, 4);
  assert.equal(flagged.invoice, 5);
  assert.equal(flagged.pctChange, 25);
});

test('no usual-cost source means no flag', () => {
  assert.equal(
    usualCost({
      invoiceUnitCost: 9,
      invoiceUnit: 'CASE',
      createNew: true,
      supplierCode: 'NONE',
    }),
    null
  );
  assert.equal(
    isUnusualInvoicePrice({
      invoiceUnitCost: 9,
      invoiceUnit: 'CASE',
      createNew: true,
    }),
    null
  );
});

test('store threshold is respected and 8% is the default', () => {
  const line = {
    invoiceUnitCost: 54,
    invoiceUnit: 'CASE',
    product: { receiveCaseCost: 50, receivePackSize: 1, packMeasureUnit: 'each' },
  };
  const exactDefault = isUnusualInvoicePrice(line);
  assert.ok(exactDefault);
  assert.equal(exactDefault.pctChange, 8);
  const exactEight = isUnusualInvoicePrice(line, 8);
  assert.ok(exactEight);
  assert.equal(exactEight.pctChange, 8);
  const overFive = isUnusualInvoicePrice(line, 5);
  assert.ok(overFive);
  assert.equal(overFive.pctChange, 8);
  const aboveDefault = isUnusualInvoicePrice({ ...line, invoiceUnitCost: 55 });
  assert.ok(aboveDefault);
  assert.equal(aboveDefault.pctChange, 10);
  const heldByStore = isUnusualInvoicePrice({ ...line, invoiceUnitCost: 55 }, 12);
  assert.equal(heldByStore, null);
});

test('exact 8% change is flagged', () => {
  const flagged = isUnusualInvoicePrice({
    invoiceUnitCost: 54,
    invoiceUnit: 'CASE',
    product: { receiveCaseCost: 50, receivePackSize: 1, packMeasureUnit: 'each' },
  });
  assert.ok(flagged);
  assert.equal(flagged.pctChange, 8);
  assert.equal(flagged.usual, 50);
  assert.equal(flagged.invoice, 54);
});

test('exact -8% change is flagged', () => {
  const flagged = isUnusualInvoicePrice({
    invoiceUnitCost: 46,
    invoiceUnit: 'CASE',
    product: { receiveCaseCost: 50, receivePackSize: 1, packMeasureUnit: 'each' },
  });
  assert.ok(flagged);
  assert.equal(flagged.pctChange, -8);
  assert.equal(flagged.usual, 50);
  assert.equal(flagged.invoice, 46);
});

test('legacy unitType LBS converts a weighed pack when packMeasureUnit is null', () => {
  const pick = usualCost({
    invoiceUnitCost: 1.4,
    invoiceUnit: 'lb.',
    product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: null, unitType: 'LBS' },
  });
  assert.ok(pick);
  assert.equal(pick.usual, 1.4);
  assert.equal(pick.basis, 'per lb');
});

test('each/unit invoice cost is compared to case cost divided by pack size', () => {
  const pick = usualCost({
    invoiceUnitCost: 1.4,
    invoiceUnit: 'units',
    product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: 'each' },
  });
  assert.ok(pick);
  assert.equal(pick.usual, 1.4);
  assert.equal(pick.invoice, 1.4);
  assert.equal(
    isUnusualInvoicePrice({
      invoiceUnitCost: 1.4,
      invoiceUnit: 'each',
      product: { receiveCaseCost: 14, receivePackSize: 10, packMeasureUnit: 'each' },
    }),
    null
  );
  assert.equal(
    usualCost({
      invoiceUnitCost: 1.4,
      invoiceUnit: 'units',
      product: { receiveCaseCost: 14, receivePackSize: null, packMeasureUnit: 'each' },
    }),
    null
  );
});
