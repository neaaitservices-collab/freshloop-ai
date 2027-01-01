import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOrderInvoiceMatch } from '@/lib/domains/orders/orderInvoiceMatch';

const bananas = {
  productId: 'bananas',
  itemName: 'Bananas',
  orderedCases: 5,
  receivedCases: 5,
  fallbackCaseCost: 18,
};

test('exact invoice match has no billed-not-received rows', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [bananas],
    invoiceLines: [{ productId: 'bananas', itemName: 'Bananas', invoicedCases: 5, caseCost: 20 }],
  });
  assert.equal(match.rows.length, 1);
  assert.equal(match.rows[0]?.hasMismatch, false);
  assert.equal(match.rows[0]?.effectiveCaseCost, 20);
  assert.equal(match.billedNotReceived.length, 0);
  assert.equal(match.orderStatus, 'RECEIVED');
});

test('short delivery billed in full flags billed not received', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [{ ...bananas, receivedCases: 3 }],
    invoiceLines: [{ productId: 'bananas', itemName: 'Bananas', invoicedCases: 5, caseCost: 20 }],
  });
  assert.equal(match.rows[0]?.hasMismatch, true);
  assert.equal(match.rows[0]?.billedNotReceivedCases, 2);
  assert.equal(match.billedNotReceived[0]?.billedNotReceivedCases, 2);
  assert.equal(match.orderStatus, 'PARTIALLY_RECEIVED');
  assert.equal(match.shortfallItemCount, 1);
});

test('not delivered but billed flags billed not received', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [{ ...bananas, receivedCases: 0 }],
    invoiceLines: [{ productId: 'bananas', itemName: 'Bananas', invoicedCases: 5, caseCost: 20 }],
  });
  assert.equal(match.billedNotReceived[0]?.itemName, 'Bananas');
  assert.equal(match.rows[0]?.billedNotReceivedCases, 5);
});

test('extra received and billed is a mismatch with billedNotReceived 0', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [{ ...bananas, receivedCases: 7 }],
    invoiceLines: [{ productId: 'bananas', itemName: 'Bananas', invoicedCases: 7, caseCost: 20 }],
  });
  assert.equal(match.rows[0]?.hasMismatch, true);
  assert.equal(match.rows[0]?.billedNotReceivedCases, 0);
  assert.equal(match.billedNotReceived.length, 0);
  assert.equal(match.orderStatus, 'RECEIVED');
});

test('order line missing from the invoice uses fallback case cost', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [bananas],
    invoiceLines: [],
  });
  assert.equal(match.rows[0]?.invoicedCases, 0);
  assert.equal(match.rows[0]?.effectiveCaseCost, 18);
  assert.equal(match.rows[0]?.hasMismatch, true);
});

test('duplicate invoice lines for the same product are summed', () => {
  const match = buildOrderInvoiceMatch({
    orderLines: [bananas],
    invoiceLines: [
      { productId: 'bananas', itemName: 'Bananas', invoicedCases: 2, caseCost: 20 },
      { productId: 'bananas', itemName: 'Bananas', invoicedCases: 3, caseCost: 21 },
    ],
  });
  assert.equal(match.rows[0]?.invoicedCases, 5);
  assert.equal(match.rows[0]?.effectiveCaseCost, 21);
  assert.equal(match.rows[0]?.hasMismatch, false);
});
