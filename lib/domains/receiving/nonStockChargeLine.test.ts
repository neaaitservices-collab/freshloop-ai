import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretInvoiceOcrModel } from '@/lib/domains/receiving/invoiceOcrModel';
import { isNonStockChargeLine } from '@/lib/domains/receiving/nonStockChargeLine';
import { isSkippedInvoiceReceipt } from '@/lib/domains/receiving/receivingLogPost';

test('fee, charge, fuel, delivery, and deposit names are non-stock', () => {
  for (const itemName of [
    'Fuel',
    'Fuel surcharge',
    'Delivery charge',
    'Service fee',
    'Pallet deposit',
    'Environmental fee',
    'See comment line',
    'Fees',
    'Bottle deposits',
  ]) {
    assert.equal(isNonStockChargeLine({ itemName }), true, itemName);
  }
  assert.equal(isNonStockChargeLine({ unit: 'CHRG' }), true);
  assert.equal(isNonStockChargeLine({ unit: 'charge' }), true);
  assert.equal(isNonStockChargeLine({ unit: 'FEE' }), true);
  assert.equal(isNonStockChargeLine({ unit: 'fees' }), true);
  assert.equal(isNonStockChargeLine({ supplierCode: 'FUEL' }), true);
  assert.equal(isNonStockChargeLine({ supplierCode: 'XCALL' }), true);
});

test('normal produce names are stock lines', () => {
  for (const itemName of [
    'Coffee beans',
    'Beefsteak tomato',
    'Delicata squash',
    'Green onions',
    'Asparagus 11lb',
  ]) {
    assert.equal(isNonStockChargeLine({ itemName }), false, itemName);
  }
});

test('OCR extract marks a delivery charge as a non-stock charge', () => {
  const model = interpretInvoiceOcrModel({
    vendorName: 'North Market',
    invoiceNumber: 'INV-CHARGE',
    invoiceDate: '2026-11-11',
    lineItems: [
      {
        name: 'Roma tomatoes',
        quantity: 2,
        unit: 'cases',
        unitCost: 18,
        totalCost: 36,
      },
      {
        name: 'Delivery charge',
        quantity: 1,
        unit: 'cases',
        unitCost: 25,
        totalCost: 25,
      },
    ],
  });
  const charge = model.excludedLines.find((line) => line.name === 'Delivery charge');
  assert.ok(charge);
  assert.equal(charge.postsStock, false);
  assert.equal(charge.lineKind, 'charge');
});

test('commit skip treats service fees and CHRG units as non-stock', () => {
  assert.equal(
    isSkippedInvoiceReceipt({
      itemName: 'Service fee',
      caseCost: 12,
      casesReceived: 1,
    }),
    true
  );
  assert.equal(
    isSkippedInvoiceReceipt({
      itemName: 'Roma tomatoes',
      originalUnitAbbrev: 'CHRG',
      caseCost: 12,
      casesReceived: 1,
    }),
    true
  );
});
