import assert from 'node:assert/strict';
import test from 'node:test';
import { PURCHASE_ORDER_OPEN_WINDOW_MS } from '@/components/features/orders/supplierMail';
import {
  computeLineReceiveStatus,
  computeOrderReceiveStatus,
  isOpenOrderForReceiving,
  poLineReceiptExternalLogId,
} from '@/lib/domains/orders/receiveAgainstOrderMath';

test('line receive status covers as ordered, extra, short, and not delivered', () => {
  assert.deepEqual(computeLineReceiveStatus(4, 4), {
    status: 'as_ordered',
    delta: 0,
    label: 'As ordered',
  });
  assert.deepEqual(computeLineReceiveStatus(4, 6), {
    status: 'extra',
    delta: 2,
    label: 'Extra 2',
  });
  assert.deepEqual(computeLineReceiveStatus(4, 1), {
    status: 'short',
    delta: 3,
    label: 'Short 3',
  });
  assert.deepEqual(computeLineReceiveStatus(4, 0), {
    status: 'not_delivered',
    delta: 4,
    label: 'Not delivered',
  });
});

test('line receive status handles fractional and zero edge cases', () => {
  assert.equal(computeLineReceiveStatus(1.5, 1.5).status, 'as_ordered');
  assert.equal(computeLineReceiveStatus(1.5, 2).label, 'Extra 0.5');
  assert.equal(computeLineReceiveStatus(1.5, 0.5).label, 'Short 1');
  assert.equal(computeLineReceiveStatus(0, 0).status, 'as_ordered');
  assert.equal(computeLineReceiveStatus(0, 2).status, 'extra');
  assert.equal(computeLineReceiveStatus(2, 0).status, 'not_delivered');
});

test('order receive status is RECEIVED only when every line is at least ordered', () => {
  assert.deepEqual(
    computeOrderReceiveStatus([
      { ordered: 2, received: 2 },
      { ordered: 1, received: 1 },
    ]),
    { status: 'RECEIVED', shortfallItemCount: 0 }
  );
  assert.deepEqual(
    computeOrderReceiveStatus([
      { ordered: 2, received: 3 },
      { ordered: 1, received: 1 },
    ]),
    { status: 'RECEIVED', shortfallItemCount: 0 }
  );
  assert.deepEqual(
    computeOrderReceiveStatus([
      { ordered: 2, received: 1 },
      { ordered: 1, received: 1 },
    ]),
    { status: 'PARTIALLY_RECEIVED', shortfallItemCount: 1 }
  );
  assert.deepEqual(
    computeOrderReceiveStatus([
      { ordered: 2, received: 0 },
      { ordered: 1, received: 1 },
    ]),
    { status: 'PARTIALLY_RECEIVED', shortfallItemCount: 1 }
  );
});

test('open-order detection keeps SENT OPENED APPROVED inside 14 days and drops closed rows', () => {
  const now = new Date('2027-01-08T12:00:00.000Z');
  const recent = new Date(now.getTime() - 2 * 86_400_000);
  const stale = new Date(now.getTime() - PURCHASE_ORDER_OPEN_WINDOW_MS - 1);
  for (const status of ['SENT', 'OPENED', 'APPROVED'] as const) {
    assert.equal(
      isOpenOrderForReceiving({ status, receivedAt: null, updatedAt: recent }, now),
      true
    );
  }
  for (const status of ['RECEIVED', 'PARTIALLY_RECEIVED', 'FAILED', 'PENDING'] as const) {
    assert.equal(
      isOpenOrderForReceiving({ status, receivedAt: null, updatedAt: recent }, now),
      false
    );
  }
  assert.equal(
    isOpenOrderForReceiving({ status: 'SENT', receivedAt: now, updatedAt: recent }, now),
    false
  );
  assert.equal(
    isOpenOrderForReceiving({ status: 'SENT', receivedAt: null, updatedAt: stale }, now),
    false
  );
});

test('poLineReceiptExternalLogId is a stable UUID distinct per order and product', () => {
  const first = poLineReceiptExternalLogId('po-1', 'prod-a');
  const again = poLineReceiptExternalLogId('po-1', 'prod-a');
  const otherProduct = poLineReceiptExternalLogId('po-1', 'prod-b');
  const otherOrder = poLineReceiptExternalLogId('po-2', 'prod-a');
  assert.equal(first, again);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, otherProduct);
  assert.notEqual(first, otherOrder);
});
