import { PURCHASE_ORDER_OPEN_WINDOW_MS } from '@/components/features/orders/supplierMail';
import { uuidV5 } from '@/lib/domains/receiving/invoiceDeliveryId';

export type OrderLineReceiveStatus = 'as_ordered' | 'extra' | 'short' | 'not_delivered';

export type OrderReceiveStatus = 'RECEIVED' | 'PARTIALLY_RECEIVED';

const OPEN_RECEIVE_STATUSES = new Set(['SENT', 'OPENED', 'APPROVED']);

/** FreshLoop namespace for deterministic receive-against-order delivery ids. */
export const RECEIVE_AGAINST_ORDER_NAMESPACE = 'a1b2c3d4-e5f6-4789-8abc-def012345678';

export function computeLineReceiveStatus(
  ordered: number,
  received: number
): { status: OrderLineReceiveStatus; delta: number; label: string } {
  const orderedCases = Number.isFinite(ordered) ? ordered : 0;
  const receivedCases = Number.isFinite(received) ? received : 0;
  if (receivedCases === 0 && orderedCases > 0) {
    return { status: 'not_delivered', delta: orderedCases, label: 'Not delivered' };
  }
  if (receivedCases === orderedCases) {
    return { status: 'as_ordered', delta: 0, label: 'As ordered' };
  }
  if (receivedCases > orderedCases) {
    const delta = receivedCases - orderedCases;
    return { status: 'extra', delta, label: `Extra ${delta}` };
  }
  const delta = orderedCases - receivedCases;
  return { status: 'short', delta, label: `Short ${delta}` };
}

export function computeOrderReceiveStatus(
  lines: readonly { ordered: number; received: number }[]
): { status: OrderReceiveStatus; shortfallItemCount: number } {
  let shortfallItemCount = 0;
  for (const line of lines) {
    if (line.received < line.ordered) shortfallItemCount += 1;
  }
  return {
    status: shortfallItemCount === 0 ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
    shortfallItemCount,
  };
}

function asTime(value: Date | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function isOpenOrderForReceiving(
  order: { status: string; receivedAt: Date | string | null; updatedAt: Date | string },
  now: Date
): boolean {
  if (!OPEN_RECEIVE_STATUSES.has(order.status)) return false;
  if (order.receivedAt !== null && order.receivedAt !== undefined && order.receivedAt !== '') {
    return false;
  }
  const updated = asTime(order.updatedAt);
  if (updated === null) return false;
  return now.getTime() - updated <= PURCHASE_ORDER_OPEN_WINDOW_MS;
}

/** Deterministic UUID so postReceipt gets a valid delivery id and idempotency key recv:<uuid>. */
export function poLineReceiptExternalLogId(purchaseOrderId: string, productId: string): string {
  return uuidV5(`po-receipt:${purchaseOrderId}:${productId}`, RECEIVE_AGAINST_ORDER_NAMESPACE);
}

export function poCreditExternalLogId(purchaseOrderId: string, productId: string): string {
  return `po-credit:${purchaseOrderId}:${productId}`;
}
