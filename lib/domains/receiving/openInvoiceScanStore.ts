import { logServerError } from '@/lib/domains/ai/apiError';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  invoiceResultFromStoredDraft,
  pickOpenInvoiceScan,
  type RestoredInvoiceScan,
} from '@/lib/domains/receiving/openInvoiceScan';
import {
  draftStoreWhere,
  draftVisibleInOperationalStore,
  loadOperationalDraftScope,
} from '@/lib/domains/receiving/invoiceDraftStoreScope';

/** Open scan for this clerk, or null when the table cannot be read. */
export async function loadOpenInvoiceScan(
  staffId: string,
  now = new Date()
): Promise<RestoredInvoiceScan | null> {
  try {
    const scope = await loadOperationalDraftScope();
    const storeFilter = draftStoreWhere(scope);
    const rows = await prisma.invoiceOcrDraft.findMany({
      where: storeFilter
        ? { staffId, consumedAt: null, AND: [storeFilter] }
        : { staffId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 1,
      select: {
        id: true,
        staffId: true,
        payload: true,
        expiresAt: true,
        consumedAt: true,
        createdAt: true,
      },
    });
    const row = pickOpenInvoiceScan(rows, staffId, now);
    return row ? invoiceResultFromStoredDraft(row) : null;
  } catch (error) {
    logServerError('loadOpenInvoiceScan', error, { staffId });
    return null;
  }
}

export type DiscardOpenScanResult = { ok: true } | { ok: false; status: 404 | 409 };

/** Close this scan without deleting it, so posted line records stay on the row. */
export async function discardOpenInvoiceScan(
  staffId: string,
  draftId: string,
  now = new Date()
): Promise<DiscardOpenScanResult> {
  const id = draftId.trim();
  if (!id) return { ok: false, status: 404 };
  const scope = await loadOperationalDraftScope();
  const storeFilter = draftStoreWhere(scope);
  const marked = await prisma.invoiceOcrDraft.updateMany({
    where: storeFilter
      ? { id, staffId, consumedAt: null, AND: [storeFilter] }
      : { id, staffId, consumedAt: null },
    data: { consumedAt: now },
  });
  if (marked.count === 0) {
    const existing = await prisma.invoiceOcrDraft.findFirst({
      where: { id, staffId },
      select: { id: true, storeId: true, consumedAt: true },
    });
    if (!existing) return { ok: false, status: 404 };
    if (!draftVisibleInOperationalStore(existing.storeId, scope)) {
      return { ok: false, status: 404 };
    }
    return { ok: false, status: 409 };
  }
  return { ok: true };
}
