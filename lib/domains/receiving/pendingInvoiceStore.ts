import type { Prisma } from '@prisma/client';
import { logServerError } from '@/lib/domains/ai/apiError';
import { prisma } from '@/lib/domains/inventory/ledger';
import { invoiceResultFromStoredDraft, type RestoredInvoiceScan } from '@/lib/domains/receiving/openInvoiceScan';
import {
  buildPendingInvoiceQueue,
  discardedDraftResult,
  PENDING_INVOICE_QUEUE_LIMIT,
  type PendingInvoiceQueueItem,
} from '@/lib/domains/receiving/pendingInvoiceQueue';
import {
  draftStoreWhere,
  draftVisibleInOperationalStore,
  loadOperationalDraftScope,
} from '@/lib/domains/receiving/invoiceDraftStoreScope';
import {
  countDraftPriceJumps,
  loadReceiveCaseCostsForProductIds,
} from '@/lib/domains/receiving/receivePriceJumpAlert.server';
import { getPriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';

export async function loadPendingInvoiceQueue(
  viewerId: string,
  now = new Date()
): Promise<PendingInvoiceQueueItem[]> {
  try {
    const scope = await loadOperationalDraftScope();
    const storeFilter = draftStoreWhere(scope);
    const rows = await prisma.invoiceOcrDraft.findMany({
      where: storeFilter
        ? { consumedAt: null, AND: [storeFilter] }
        : { consumedAt: null },
      orderBy: { createdAt: 'desc' },
      take: PENDING_INVOICE_QUEUE_LIMIT * 2,
      select: {
        id: true,
        staffId: true,
        payload: true,
        expiresAt: true,
        consumedAt: true,
        createdAt: true,
      },
    });

    const staffIds = [...new Set(rows.map((row) => row.staffId))];
    let names = new Map<string, string>();
    try {
      if (staffIds.length > 0) {
        const users = await prisma.user.findMany({
          where: { id: { in: staffIds } },
          select: { id: true, name: true },
        });
        names = new Map(users.map((user) => [user.id, user.name]));
      }
    } catch (nameError) {
      logServerError('loadPendingInvoiceQueue.names', nameError, { viewerId });
    }

    const queue = buildPendingInvoiceQueue(rows, { viewerId, names, now });
    const productIds = [
      ...new Set(
        rows.flatMap((row) => {
          const payload = row.payload;
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
          const lines = (payload as { lines?: unknown }).lines;
          if (!Array.isArray(lines)) return [];
          return lines
            .map((line) =>
              line && typeof line === 'object' && !Array.isArray(line)
                ? (line as { product_id?: string }).product_id?.trim()
                : ''
            )
            .filter((id): id is string => Boolean(id));
        })
      ),
    ];
    const [receiveCosts, threshold] = await Promise.all([
      loadReceiveCaseCostsForProductIds(productIds),
      getPriceChangeThresholdPct(),
    ]);
    return queue.map((item) => {
      const row = rows.find((entry) => entry.id === item.draftId);
      const payload = row?.payload;
      const lines =
        payload && typeof payload === 'object' && !Array.isArray(payload) && Array.isArray((payload as { lines?: unknown }).lines)
          ? ((payload as { lines: Array<{ product_id?: string; unit_cost?: number; create_new?: boolean }> }).lines ?? [])
          : [];
      return {
        ...item,
        priceJumpCount: countDraftPriceJumps(lines, receiveCosts, threshold),
      };
    });
  } catch (error) {
    logServerError('loadPendingInvoiceQueue', error, { viewerId });
    return [];
  }
}

export async function loadPendingInvoiceScan(
  draftId: string,
  now = new Date()
): Promise<RestoredInvoiceScan | null> {
  const id = draftId.trim();
  if (!id) return null;
  try {
    const scope = await loadOperationalDraftScope();
    const storeFilter = draftStoreWhere(scope);
    const row = await prisma.invoiceOcrDraft.findFirst({
      where: storeFilter
        ? { id, consumedAt: null, AND: [storeFilter] }
        : { id, consumedAt: null },
      select: { id: true, payload: true },
    });
    if (!row) return null;
    const restored = invoiceResultFromStoredDraft(row);
    if (!restored?.pageScan) return null;
    return restored;
  } catch (error) {
    logServerError('loadPendingInvoiceScan', error, { draftId: id });
    return null;
  }
}

export type DiscardPendingResult = { ok: true } | { ok: false; status: 404 | 409 };

export async function discardPendingInvoiceDraft(
  actorId: string,
  draftId: string,
  now = new Date()
): Promise<DiscardPendingResult> {
  const id = draftId.trim();
  if (!id) return { ok: false, status: 404 };
  try {
    const scope = await loadOperationalDraftScope();
    const storeFilter = draftStoreWhere(scope);
    const marked = await prisma.invoiceOcrDraft.updateMany({
      where: storeFilter
        ? { id, consumedAt: null, AND: [storeFilter] }
        : { id, consumedAt: null },
      data: {
        consumedAt: now,
        result: discardedDraftResult(actorId, now) as Prisma.InputJsonValue,
      },
    });
    if (marked.count === 0) {
      const existing = await prisma.invoiceOcrDraft.findFirst({
        where: { id },
        select: { id: true, storeId: true, consumedAt: true },
      });
      if (!existing) return { ok: false, status: 404 };
      if (!draftVisibleInOperationalStore(existing.storeId, scope)) {
        return { ok: false, status: 404 };
      }
      return { ok: false, status: 409 };
    }
    return { ok: true };
  } catch (error) {
    logServerError('discardPendingInvoiceDraft', error, { actorId, draftId: id });
    return { ok: false, status: 404 };
  }
}