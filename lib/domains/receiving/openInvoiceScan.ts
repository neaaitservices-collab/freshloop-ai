import type { Department } from '@prisma/client';
import type { OcrDraftLine, OcrDraftPayload } from '@/lib/domains/receiving/invoiceOcrCommit';
import { duplicateNoteForScan, readStoredPageScan } from '@/lib/domains/receiving/invoicePageScan';
import { gateStoredOcrDraft } from '@/lib/domains/receiving/sampleReceivingGuard';
import { receivingLogsFromInvoice } from '@/lib/domains/receiving/receivingBridge';
import type { ReceivingLog } from '@/lib/domains/receiving/yieldPricing';
import type { InvoiceOcrResult } from '@/lib/types';

export interface RestoredPageScan {
  scanStatus: 'scanning' | 'ready' | 'failed';
  scanAudited: boolean;
  pageCount: number;
  pages: Array<{ index: number; status: 'pending' | 'scanning' | 'read' | 'failed'; error?: string }>;
  dedupedCount: number;
  dedupedFrom: number[];
  totalsFromPage: number | null;
  duplicateNote: string;
  printedSubtotal?: number;
  printedHst?: number;
  printedPst?: number;
  printedGst?: number;
  blockers: string[];
  reviewFlags: string[];
  clientScanId?: string;
  invoiceDateNeedsConfirm?: boolean;
  invoiceDateConfirmReason?: string;
}

export interface RestoredInvoiceScan extends InvoiceOcrResult {
  postedLineIndexes: number[];
  pageScan?: RestoredPageScan;
}

const DEPARTMENTS = new Set<Department>([
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'PANTRY',
  'DELI_KITCHEN',
  'GROCERY',
  'BEER_ALCOHOL',
]);

const EMPTY_BREAKDOWN: InvoiceOcrResult['departmentBreakdown'] = {
  PRODUCE: 0,
  DAIRY: 0,
  BAKERY: 0,
  PANTRY: 0,
  DELI_KITCHEN: 0,
  GROCERY: 0,
};

export interface OpenScanRow {
  id: string;
  staffId: string;
  payload: unknown;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

function departmentOf(value: unknown): Department {
  return typeof value === 'string' && DEPARTMENTS.has(value as Department)
    ? (value as Department)
    : 'PRODUCE';
}

function readPayload(raw: unknown): OcrDraftPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const payload = raw as Partial<OcrDraftPayload>;
  const scan = readStoredPageScan(raw);
  if (!Array.isArray(payload.lines) || (payload.lines.length === 0 && !scan)) return null;
  return {
    vendorName: typeof payload.vendorName === 'string' ? payload.vendorName : '',
    invoiceNumber: typeof payload.invoiceNumber === 'string' ? payload.invoiceNumber : '',
    invoiceDate: typeof payload.invoiceDate === 'string' ? payload.invoiceDate : '',
    totalAmount: Number(payload.totalAmount) || 0,
    departmentBreakdown:
      payload.departmentBreakdown && typeof payload.departmentBreakdown === 'object'
        ? payload.departmentBreakdown
        : {},
    lines: (Array.isArray(payload.lines) ? payload.lines : []) as OcrDraftLine[],
    ...(payload.invoiceDateNeedsConfirm ? { invoiceDateNeedsConfirm: true } : {}),
    ...(typeof payload.invoiceDateConfirmReason === 'string'
      ? { invoiceDateConfirmReason: payload.invoiceDateConfirmReason }
      : {}),
  };
}

function breakdownOf(raw: Record<string, number> | undefined): InvoiceOcrResult['departmentBreakdown'] {
  const next = { ...EMPTY_BREAKDOWN };
  if (!raw) return next;
  for (const key of Object.keys(next) as Array<keyof typeof next>) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) next[key] = value;
  }
  return next;
}

export function postedLineIndexesOf(payload: unknown): number[] {
  if (!payload || typeof payload !== 'object') return [];
  const value = (payload as { postedLineIndexes?: unknown }).postedLineIndexes;
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((entry): entry is number => Number.isInteger(entry) && (entry as number) >= 0)),
  ];
}

/** Rebuild the receive-screen invoice from the stored OCR draft. Line indexes stay aligned. */
export function invoiceResultFromStoredDraft(row: {
  id: string;
  payload: unknown;
}): RestoredInvoiceScan | null {
  const payload = readPayload(row.payload);
  if (!payload) return null;
  const supplierRaw =
    row.payload && typeof row.payload === 'object'
      ? (row.payload as { supplierId?: unknown }).supplierId
      : undefined;
  const supplierId = typeof supplierRaw === 'string' ? supplierRaw.trim() : '';
  const lineItems = payload.lines.map((line, index) => {
    const quantity = Number(line.quantity) > 0 ? Number(line.quantity) : 0;
    const unitCost = Number(line.unit_cost) >= 0 ? Number(line.unit_cost) : 0;
    const kind = line.quantity_kind === 'cases' ? 'cases' : 'units';
    const name = line.line_name?.trim() || `Unread line ${index + 1}`;
    return {
      name,
      department: departmentOf(line.department),
      quantity,
      unit: kind,
      casePackSize: Number(line.case_pack_size) > 0 ? Number(line.case_pack_size) : 1,
      subUnit: 'units',
      unitCost,
      totalCost: Number((quantity * unitCost).toFixed(2)),
      productId: line.product_id?.trim() || null,
      ...(line.matched_product_name?.trim() ? { matchedProductName: line.matched_product_name.trim() } : {}),
      ...(line.supplier_code?.trim() ? { supplierCode: line.supplier_code.trim() } : {}),
      ...(line.printed_name?.trim() ? { printedName: line.printed_name.trim() } : {}),
      ...(line.match_source ? { matchSource: line.match_source } : {}),
      ...(line.match_printed_value?.trim() ? { matchPrintedValue: line.match_printed_value.trim() } : {}),
      quantityUnreadable: line.quantity_unreadable === true,
      costUnreadable: line.cost_unreadable === true,
      nameUnreadable: line.name_unreadable === true,
      unitInvalid: line.unit_invalid === true,
      lineTotalMismatch: line.line_total_mismatch === true,
      departmentAssumed: line.department_assumed === true,
      fuzzyAmbiguous: line.fuzzy_ambiguous === true,
      createNew: line.create_new === true,
      ...(typeof line.retail_price === 'number' ? { retailPrice: line.retail_price } : {}),
      ...(line.pack_unit?.trim() ? { packUnit: line.pack_unit.trim() } : {}),
      ...(typeof line.shelf_life_days === 'number' ? { shelfLifeDays: line.shelf_life_days } : {}),
      lineConfidence: line.line_confidence,
      requires_approval: line.requires_approval === true,
      needsManualReview: line.requires_approval === true,
      ...(typeof line.page === 'number' ? { page: line.page } : {}),
      ...(line.unit ? { unit: line.quantity_kind === 'cases' ? 'cases' : line.unit } : {}),
      ...(line.not_received === true ? { not_received: true } : {}),
    };
  });
  const restoredPage = pageScanOf(row.payload);
  return {
    vendorName: payload.vendorName.trim(),
    invoiceNumber: payload.invoiceNumber.trim(),
    invoiceDate: payload.invoiceDate,
    totalAmount: payload.totalAmount,
    departmentBreakdown: breakdownOf(payload.departmentBreakdown),
    lineItems,
    draftId: row.id,
    postedLineIndexes: postedLineIndexesOf(row.payload),
    ...(supplierId ? { supplierId } : {}),
    ...(restoredPage ? { pageScan: restoredPage } : {}),
  };
}

function pageScanOf(raw: unknown): RestoredInvoiceScan['pageScan'] {
  const scan = readStoredPageScan(raw);
  if (!scan) return undefined;
  return {
    scanStatus: scan.scanStatus,
    scanAudited: scan.scanAudited,
    pageCount: scan.pageCount,
    pages: scan.scanPages.map((page) => ({
      index: page.index,
      status: page.status,
      ...(page.error ? { error: page.error } : {}),
    })),
    dedupedCount: scan.dedupedCount,
    dedupedFrom: scan.dedupedFrom,
    totalsFromPage: scan.totalsFromPage,
    duplicateNote: duplicateNoteForScan(scan),
    ...(scan.printedSubtotal !== undefined ? { printedSubtotal: scan.printedSubtotal } : {}),
    ...(scan.printedHst !== undefined ? { printedHst: scan.printedHst } : {}),
    ...(scan.printedPst !== undefined ? { printedPst: scan.printedPst } : {}),
    ...(scan.printedGst !== undefined ? { printedGst: scan.printedGst } : {}),
    blockers: scan.pageScanBlockers,
    reviewFlags: scan.pageScanReviewFlags,
    ...(scan.clientScanId ? { clientScanId: scan.clientScanId } : {}),
    ...(scan.invoiceDateNeedsConfirm
      ? {
          invoiceDateNeedsConfirm: true,
          ...(scan.invoiceDateConfirmReason ? { invoiceDateConfirmReason: scan.invoiceDateConfirmReason } : {}),
        }
      : {}),
  };
}

/** Posted lines stay in the list so later lines keep their stored indexes. */
export function restoredScanLogs(scan: RestoredInvoiceScan): ReceivingLog[] {
  const posted = new Set(scan.postedLineIndexes);
  return receivingLogsFromInvoice(scan).map((log) =>
    typeof log.draftLineIndex === 'number' && posted.has(log.draftLineIndex)
      ? { ...log, alreadyPosted: true }
      : log
  );
}

/** The newest unconsumed scan for this clerk. An older open draft is not a fallback. */
export function pickOpenInvoiceScan(
  rows: OpenScanRow[],
  staffId: string,
  now = new Date()
): OpenScanRow | null {
  const newest = rows
    .filter((row) => row.staffId === staffId && row.consumedAt === null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!newest) return null;
  const payload = readPayload(newest.payload);
  if (!payload) return null;
  const gate = gateStoredOcrDraft(
    { expiresAt: newest.expiresAt, payload: { invoiceNumber: payload.invoiceNumber } },
    now.getTime()
  );
  if (!gate.ok) return null;
  if (!invoiceResultFromStoredDraft(newest)) return null;
  return newest;
}
