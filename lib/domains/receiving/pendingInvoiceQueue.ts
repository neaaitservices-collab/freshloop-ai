import {
  invoiceResultFromStoredDraft,
  type RestoredInvoiceScan,
} from '@/lib/domains/receiving/openInvoiceScan';
import { gateStoredOcrDraft } from '@/lib/domains/receiving/sampleReceivingGuard';

export const PENDING_INVOICE_TTL_MS = 72 * 60 * 60 * 1000;
export const PENDING_INVOICE_QUEUE_LIMIT = 50;

export type PendingInvoiceStatus = 'ready' | 'scanning' | 'failed';

export interface PendingInvoiceQueueItem {
  draftId: string;
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  totalAmount: number;
  lineCount: number;
  postedLineCount: number;
  pageCount: number;
  status: PendingInvoiceStatus;
  scannedById: string;
  scannedByName: string | null;
  ownedByViewer: boolean;
  createdAt: string;
  expiresAt: string;
  priceJumpCount?: number;
}

export interface PendingQueueRow {
  id: string;
  staffId: string;
  payload: unknown;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface BuildPendingQueueOptions {
  viewerId: string;
  names?: ReadonlyMap<string, string>;
  now?: Date;
  limit?: number;
  restore?: (row: PendingQueueRow) => RestoredInvoiceScan | null;
}

function finiteNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function invoiceNumberFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const raw = (payload as { invoiceNumber?: unknown }).invoiceNumber;
  return typeof raw === 'string' ? raw : '';
}

function scanStatusOf(
  status: string | undefined
): PendingInvoiceStatus | null {
  if (status === 'ready' || status === 'scanning' || status === 'failed') return status;
  return null;
}

export function buildPendingInvoiceQueue(
  rows: PendingQueueRow[],
  options: BuildPendingQueueOptions
): PendingInvoiceQueueItem[] {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const limit = options.limit ?? PENDING_INVOICE_QUEUE_LIMIT;
  const restore = options.restore ?? ((row) => invoiceResultFromStoredDraft(row));
  const names = options.names;

  const items: PendingInvoiceQueueItem[] = [];

  for (const row of rows) {
    if (row.consumedAt !== null) continue;
    const gate = gateStoredOcrDraft(
      { expiresAt: row.expiresAt, payload: { invoiceNumber: invoiceNumberFromPayload(row.payload) } },
      nowMs
    );
    if (!gate.ok) continue;
    const restored = restore(row);
    if (!restored?.pageScan) continue;
    const status = scanStatusOf(restored.pageScan.scanStatus);
    if (!status) continue;

    items.push({
      draftId: row.id,
      vendorName: restored.vendorName ?? '',
      invoiceNumber: restored.invoiceNumber ?? '',
      invoiceDate: restored.invoiceDate ?? '',
      totalAmount: finiteNumber(restored.totalAmount),
      lineCount: restored.lineItems.length,
      postedLineCount: restored.postedLineIndexes.length,
      pageCount: restored.pageScan.pageCount,
      status,
      scannedById: row.staffId,
      scannedByName: names?.get(row.staffId) ?? null,
      ownedByViewer: row.staffId === options.viewerId,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    });
  }

  items.sort((a, b) => {
    const byTime = b.createdAt.localeCompare(a.createdAt);
    if (byTime !== 0) return byTime;
    return a.draftId.localeCompare(b.draftId);
  });

  return items.slice(0, limit);
}

const MS_MINUTE = 60 * 1000;
const MS_HOUR = 60 * MS_MINUTE;
const MS_DAY = 24 * MS_HOUR;

export function pendingInvoiceAgeLabel(createdAtIso: string, now = new Date()): string {
  const created = Date.parse(createdAtIso);
  if (!Number.isFinite(created)) return 'just now';
  let delta = now.getTime() - created;
  if (delta < 0) delta = 0;
  if (delta < 60 * 1000) return 'just now';
  const minutes = Math.floor(delta / MS_MINUTE);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(delta / MS_HOUR);
  if (hours < 48) return `${hours} h ago`;
  const days = Math.floor(delta / MS_DAY);
  return `${days} d ago`;
}

export function pendingInvoiceTitle(item: PendingInvoiceQueueItem): string {
  if (item.vendorName.trim()) return item.vendorName.trim();
  if (item.status === 'scanning') return 'Invoice (reading…)';
  return 'Unnamed supplier';
}

export function pendingInvoiceStatusLabel(status: PendingInvoiceStatus): string {
  if (status === 'ready') return 'Waiting for manager';
  if (status === 'scanning') return 'Scanning';
  return 'Failed';
}

function parseQueueItem(raw: unknown): PendingInvoiceQueueItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const status = scanStatusOf(typeof row.status === 'string' ? row.status : undefined);
  if (!status) return null;
  const draftId = typeof row.draftId === 'string' ? row.draftId.trim() : '';
  if (!draftId) return null;
  const scannedById = typeof row.scannedById === 'string' ? row.scannedById : '';
  if (!scannedById) return null;
  const createdAt = typeof row.createdAt === 'string' ? row.createdAt : '';
  const expiresAt = typeof row.expiresAt === 'string' ? row.expiresAt : '';
  if (!createdAt || !expiresAt) return null;

  return {
    draftId,
    vendorName: typeof row.vendorName === 'string' ? row.vendorName : '',
    invoiceNumber: typeof row.invoiceNumber === 'string' ? row.invoiceNumber : '',
    invoiceDate: typeof row.invoiceDate === 'string' ? row.invoiceDate : '',
    totalAmount: finiteNumber(row.totalAmount),
    lineCount: finiteNumber(row.lineCount),
    postedLineCount: finiteNumber(row.postedLineCount),
    pageCount: finiteNumber(row.pageCount),
    status,
    scannedById,
    scannedByName: typeof row.scannedByName === 'string' ? row.scannedByName : null,
    ownedByViewer: row.ownedByViewer === true,
    createdAt,
    expiresAt,
    priceJumpCount:
      typeof row.priceJumpCount === 'number' && Number.isFinite(row.priceJumpCount)
        ? row.priceJumpCount
        : undefined,
  };
}

export function readPendingQueueResponse(json: unknown): PendingInvoiceQueueItem[] {
  try {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
    const pending = (json as { pending?: unknown }).pending;
    if (!Array.isArray(pending)) return [];
    const out: PendingInvoiceQueueItem[] = [];
    for (const entry of pending) {
      const parsed = parseQueueItem(entry);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

export function pendingDiscardMessage(status: number): string {
  if (status === 409) return 'This invoice was already received.';
  if (status === 404) return 'That invoice is no longer in the queue.';
  return 'The invoice could not be discarded. Try again.';
}

export function discardedDraftResult(
  actorId: string,
  now = new Date()
): { discarded: true; discardedBy: string; discardedAt: string } {
  return {
    discarded: true,
    discardedBy: actorId,
    discardedAt: now.toISOString(),
  };
}

export function isDiscardedDraftResult(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return (value as { discarded?: unknown }).discarded === true;
}