import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isWeighedInvoiceLine,
  productHasNonWeightPack,
  shouldPreserveCasePackOnWeighedReceipt,
  shouldSkipSameCommitProductReuse,
  shouldSkipWeighedSupplierCodeLearn,
} from '@/lib/domains/receiving/weighedInvoiceLine';

test('LB, LBS, KG, and lbs are weighed invoice lines', () => {
  assert.equal(isWeighedInvoiceLine('LB'), true);
  assert.equal(isWeighedInvoiceLine('LBS'), true);
  assert.equal(isWeighedInvoiceLine('KG'), true);
  assert.equal(isWeighedInvoiceLine('lbs'), true);
});

test('BAG, CASE, FLAT, BOX, EACH, and BUNCH are not weighed invoice lines', () => {
  assert.equal(isWeighedInvoiceLine('BAG'), false);
  assert.equal(isWeighedInvoiceLine('CASE'), false);
  assert.equal(isWeighedInvoiceLine('FLAT'), false);
  assert.equal(isWeighedInvoiceLine('BOX'), false);
  assert.equal(isWeighedInvoiceLine('EACH'), false);
  assert.equal(isWeighedInvoiceLine('BUNCH'), false);
});

test('same-commit reuse is skipped when supplier codes differ', () => {
  assert.equal(
    shouldSkipSameCommitProductReuse({
      reusedProductCreatedEarlierInThisCommit: true,
      currentSupplierCode: 'BE02QL',
      priorSupplierCode: 'BE02Q',
      currentUnit: 'BAG',
      priorUnit: 'BAG',
    }),
    true
  );
});

test('same-commit reuse is skipped when one line is weighed and the other is not', () => {
  assert.equal(
    shouldSkipSameCommitProductReuse({
      reusedProductCreatedEarlierInThisCommit: true,
      currentSupplierCode: 'BE02QL',
      priorSupplierCode: 'BE02QL',
      currentUnit: 'LBS',
      priorUnit: 'BAG',
    }),
    true
  );
});

test('same-commit reuse keeps a pre-existing catalog product', () => {
  assert.equal(
    shouldSkipSameCommitProductReuse({
      reusedProductCreatedEarlierInThisCommit: false,
      currentSupplierCode: 'BE02QL',
      priorSupplierCode: 'BE02Q',
      currentUnit: 'LBS',
      priorUnit: 'BAG',
    }),
    false
  );
});

test('a weighed receipt preserves an existing bag case cost and pack', () => {
  const bag = {
    packMeasureUnit: 'each',
    unitType: 'UNIT',
    receivePackSize: 10,
    receiveCaseCost: 14,
  };
  assert.equal(productHasNonWeightPack(bag), true);
  assert.equal(shouldPreserveCasePackOnWeighedReceipt('LBS', bag), true);
  assert.equal(shouldPreserveCasePackOnWeighedReceipt('BAG', bag), false);
});

test('a weighed receipt preserves a bag pack when case cost is missing or zero', () => {
  const bag = {
    packMeasureUnit: 'each',
    unitType: 'UNIT',
    receivePackSize: 10,
  };
  assert.equal(shouldPreserveCasePackOnWeighedReceipt('LBS', { ...bag, receiveCaseCost: null }), true);
  assert.equal(shouldPreserveCasePackOnWeighedReceipt('LBS', { ...bag, receiveCaseCost: 0 }), true);
});

test('legacy unitType KG is a weight pack', () => {
  assert.equal(
    productHasNonWeightPack({
      packMeasureUnit: null,
      unitType: 'KG',
      receivePackSize: 1,
    }),
    false
  );
});

test('a weighed supplier code is not learned onto a bag or case item', () => {
  const bag = {
    packMeasureUnit: 'each',
    receivePackSize: 10,
    unitType: 'UNIT',
  };
  assert.equal(shouldSkipWeighedSupplierCodeLearn('LBS', bag), true);
  assert.equal(shouldSkipWeighedSupplierCodeLearn('BAG', bag), false);
  assert.equal(
    shouldSkipWeighedSupplierCodeLearn('KG', {
      packMeasureUnit: 'lb',
      receivePackSize: 1,
      unitType: 'LBS',
    }),
    false
  );
});
