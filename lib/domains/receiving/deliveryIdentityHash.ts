import 'server-only';

import { createHash } from 'node:crypto';
import type { ReceivingDeliveryFingerprint } from '@/lib/domains/receiving/deliveryIdentity';

function normQty(value: number): number {
  return Number(value.toFixed(4));
}

/** Stable comparison payload. The UUID remains the identity; this only detects edits. */
export function receivingDeliveryPayloadHash(input: ReceivingDeliveryFingerprint): string {
  const canonical = JSON.stringify({
    itemName: input.itemName.trim().toLowerCase(),
    productId: input.productId?.trim() || null,
    casesReceived: normQty(input.casesReceived),
    caseCost: normQty(input.caseCost),
    packSize: normQty(input.packSize),
    splitFactor: normQty(input.splitFactor),
  });
  return createHash('sha256').update(canonical).digest('hex');
}
