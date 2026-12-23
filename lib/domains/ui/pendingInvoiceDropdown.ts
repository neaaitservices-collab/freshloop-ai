import type { PendingInvoiceStatus } from '@/lib/domains/receiving/pendingInvoiceQueue';

export const PENDING_INVOICE_COLLAPSED_HELPER_DISCARD =
  'Tap to review or discard scanned invoices';
export const PENDING_INVOICE_COLLAPSED_HELPER_NO_DISCARD =
  'Tap to review scanned invoices';
export const PENDING_INVOICE_EXPANDED_HELPER =
  'Scanned invoices wait here until someone receives them.';

export function pendingInvoiceCollapsedHelper(canDiscard: boolean): string {
  return canDiscard
    ? PENDING_INVOICE_COLLAPSED_HELPER_DISCARD
    : PENDING_INVOICE_COLLAPSED_HELPER_NO_DISCARD;
}

export function countPendingInvoicesWithStatus(
  statuses: readonly PendingInvoiceStatus[],
  status: PendingInvoiceStatus
): number {
  let count = 0;
  for (const s of statuses) {
    if (s === status) count += 1;
  }
  return count;
}

export function pendingInvoiceSummaryPillLabel(
  readyCount: number,
  failedCount: number
): string | null {
  if (readyCount > 0) return `${readyCount} Ready`;
  if (failedCount > 0) return `${failedCount} Failed`;
  return null;
}