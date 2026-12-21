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

export async function loadPendingInvoiceQueue(
  viewerId: string,
  now = new Date()
): Promise<PendingInvoiceQueueItem[]> {
  try {
    const rows = await prisma.invoiceOcrDraft.findMany({
      where: { consumedAt: null, expiresAt: { gt: now } },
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

    return buildPendingInvoiceQueue(rows, { viewerId, names, now });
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
    const row = await prisma.invoiceOcrDraft.findFirst({
      where: { id, consumedAt: null, expiresAt: { gt: now } },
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
    const marked = await prisma.invoiceOcrDraft.updateMany({
      where: { id, consumedAt: null },
      data: {
        consumedAt: now,
        result: discardedDraftResult(actorId, now) as Prisma.InputJsonValue,
      },
    });
    if (marked.count === 0) {
      const existing = await prisma.invoiceOcrDraft.findFirst({
        where: { id },
        select: { id: true },
      });
      return existing ? { ok: false, status: 409 } : { ok: false, status: 404 };
    }
    return { ok: true };
  } catch (error) {
    logServerError('discardPendingInvoiceDraft', error, { actorId, draftId: id });
    return { ok: false, status: 404 };
  }
}