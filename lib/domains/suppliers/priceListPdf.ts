import { z } from 'zod';
import { invoicePdfPageCount, invoicePhotoKind } from '@/lib/domains/ai/invoiceScan';
import { processInvoiceOcr } from '@/lib/domains/ai/gemini';
import { lineNeedsManualReview } from '@/lib/domains/receiving/invoiceOcrConfidence';
import type { InvoiceLineItemExtract } from '@/lib/types';
import {
  parsePriceListCsv,
  PRICE_LIST_NEEDS_REVIEW_UNIT,
  type ParsedPriceListRow,
} from '@/lib/domains/suppliers/priceListParse';
import {
  parsePriceListPdfLayout,
  PRICE_LIST_LAYOUT_DEFAULT_UNIT,
  type PriceListPdfLayoutPage,
} from '@/lib/domains/suppliers/priceListPdfLayout';

export const PRICE_LIST_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const PRICE_LIST_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const PRICE_LIST_PDF_MAX_PAGES = 20;
export const PRICE_LIST_OCR_TIMEOUT_MS = 30_000;
/** Vertical tolerance (pt) when grouping PDF text items into table rows. */
export const PRICE_LIST_PDF_ROW_Y_TOLERANCE = 3;
export { PRICE_LIST_NEEDS_REVIEW_UNIT };

export type PdfParsedPriceListRow = ParsedPriceListRow & { needsReview?: boolean };

export class PriceListOcrTimeoutError extends Error {
  constructor() {
    super('Price list OCR timed out after 30 seconds. Try a smaller PDF or upload CSV.');
    this.name = 'PriceListOcrTimeoutError';
  }
}

const priceListRowSchema = z
  .object({
    rawName: z.string().trim().min(1).max(200),
    supplierSku: z.string().trim().max(64).nullable(),
    packDescription: z.string().trim().max(120).nullable(),
    unitCost: z.number().finite().min(0).max(999_999),
    unit: z.string().trim().min(1).max(24),
  })
  .strict();

export type PriceListOcrRunner = typeof processInvoiceOcr;

export function isPriceListPdfFileName(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.pdf');
}

export function isPriceListImageFileName(fileName: string): boolean {
  return /\.(jpe?g|png|webp)$/i.test(fileName.trim());
}

function priceListPdfTooManyPagesMessage(): string {
  return `This PDF has too many pages. Send ${PRICE_LIST_PDF_MAX_PAGES} pages or fewer.`;
}

export function assertPriceListPdfBuffer(buffer: Buffer): void {
  if (buffer.byteLength > PRICE_LIST_PDF_MAX_BYTES) {
    throw new Error('File exceeds 10 MB.');
  }
  if (invoicePhotoKind(buffer) !== 'pdf') {
    throw new Error('Upload must be a PDF file.');
  }
  const latin = buffer.toString('latin1');
  if (latin.includes('/Encrypt')) {
    throw new Error('This PDF is encrypted. Send an unlocked copy.');
  }
  if (!latin.includes('%%EOF')) {
    throw new Error('This PDF is incomplete.');
  }
  const pages = invoicePdfPageCount(buffer);
  if (pages != null && pages > PRICE_LIST_PDF_MAX_PAGES) {
    throw new Error(priceListPdfTooManyPagesMessage());
  }
}

type PdfTextItemLike = { str: string; transform: number[]; width?: number };

export function countPriceListDecimalTokens(text: string): number {
  return (text.match(/\$?\d+[.,]\d{1,2}/g) ?? []).length;
}

/** True when digital PDF text likely has a full table but row grouping yielded too few parsed rows. */
export function priceListPdfDigitalExtractionInsufficient(
  text: string,
  pageCount: number,
  parsedRowCount: number
): boolean {
  const compact = text.replace(/\s+/g, '');
  const priceTokens = countPriceListDecimalTokens(text);
  const hasSubstantialText = compact.length > 150 || priceTokens >= 3;
  if (!hasSubstantialText) return false;
  const minRowsForPages = 3 * Math.max(1, pageCount);
  if (parsedRowCount >= minRowsForPages) return false;
  if (priceTokens >= Math.max(5, pageCount * 3)) return true;
  const visualLines = text.split('\n').filter((line) => line.trim()).length;
  if (parsedRowCount < Math.min(visualLines, minRowsForPages) && priceTokens >= pageCount * 2) return true;
  return false;
}

export function joinPdfTextItemsIntoPageText(items: PdfTextItemLike[]): string {
  const positioned = items
    .map((item) => ({
      str: item.str ?? '',
      x: item.transform[4] ?? 0,
      y: item.transform[5] ?? 0,
      width: item.width,
    }))
    .filter((item) => item.str.length > 0);
  positioned.sort((a, b) => {
    if (Math.abs(a.y - b.y) > PRICE_LIST_PDF_ROW_Y_TOLERANCE) return b.y - a.y;
    return a.x - b.x;
  });
  const rowBuckets: Array<typeof positioned> = [];
  for (const item of positioned) {
    const current = rowBuckets[rowBuckets.length - 1];
    const rowY = current?.[0]?.y;
    if (current && rowY != null && Math.abs(rowY - item.y) <= PRICE_LIST_PDF_ROW_Y_TOLERANCE) {
      current.push(item);
    } else {
      rowBuckets.push([item]);
    }
  }
  const lines = rowBuckets.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let out = '';
    let prevEndX = Number.NEGATIVE_INFINITY;
    const columnGapPt = 8;
    for (const cell of row) {
      const gap = cell.x - prevEndX;
      if (out) {
        out += gap > columnGapPt ? '  ' : ' ';
      }
      out += cell.str;
      const approxWidth = cell.width ?? cell.str.length * 5.5;
      prevEndX = cell.x + approxWidth;
    }
    return out.trim();
  });
  return lines.filter(Boolean).join('\n');
}

export function assertPriceListImageBuffer(buffer: Buffer): void {
  if (buffer.byteLength > PRICE_LIST_IMAGE_MAX_BYTES) {
    throw new Error('File exceeds 10 MB.');
  }
  const kind = invoicePhotoKind(buffer);
  if (kind === 'jpeg' || kind === 'png' || kind === 'webp') return;
  throw new Error('Upload must be a JPG, PNG, or WEBP image.');
}

function imageMimeType(buffer: Buffer): string {
  const kind = invoicePhotoKind(buffer);
  if (kind === 'jpeg') return 'image/jpeg';
  if (kind === 'png') return 'image/png';
  if (kind === 'webp') return 'image/webp';
  throw new Error('Upload must be a JPG, PNG, or WEBP image.');
}

async function openPdfDocument(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
}

async function extractPriceListPdfPages(
  buffer: Buffer
): Promise<{ pages: PriceListPdfLayoutPage[]; text: string; pageCount: number }> {
  assertPriceListPdfBuffer(buffer);
  const doc = await openPdfDocument(new Uint8Array(buffer));
  try {
    if (doc.numPages > PRICE_LIST_PDF_MAX_PAGES) {
      throw new Error(priceListPdfTooManyPagesMessage());
    }
    if (doc.numPages < 1) {
      throw new Error('This PDF has no pages.');
    }
    const pages: PriceListPdfLayoutPage[] = [];
    const chunks: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const textItems: PdfTextItemLike[] = [];
      for (const item of content.items) {
        if (!('str' in item) || typeof item.str !== 'string') continue;
        textItems.push({
          str: item.str,
          transform: item.transform,
          width: typeof item.width === 'number' ? item.width : undefined,
        });
      }
      pages.push({ items: textItems, width: viewport.width, height: viewport.height });
      chunks.push(joinPdfTextItemsIntoPageText(textItems));
    }
    return { pages, text: chunks.join('\n'), pageCount: doc.numPages };
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

export async function extractTextFromPriceListPdf(buffer: Buffer): Promise<{ text: string; pageCount: number }> {
  const extracted = await extractPriceListPdfPages(buffer);
  return { text: extracted.text, pageCount: extracted.pageCount };
}

export function priceListPdfLooksScanned(text: string, pageCount: number): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < Math.max(24, pageCount * 32)) return true;
  const letters = compact.replace(/[^A-Za-z0-9]/g, '').length;
  return letters < pageCount * 20;
}

function ocrLineNeedsReview(line: InvoiceLineItemExtract): boolean {
  if (line.needsManualReview) return true;
  if (line.nameUnreadable) return true;
  if (!line.name?.trim()) return true;
  if (!Number.isFinite(line.unitCost) || line.unitCost < 0) return true;
  const confidence = line.lineConfidence ?? line.extractionConfidence;
  if (typeof confidence === 'number' && lineNeedsManualReview(confidence)) return true;
  return false;
}

function finalizePdfRow(row: PdfParsedPriceListRow, lineNumber: number): PdfParsedPriceListRow {
  const candidate = {
    rawName: row.rawName.trim(),
    supplierSku: row.supplierSku?.trim() || null,
    packDescription: row.packDescription?.trim() || null,
    unitCost: row.unitCost,
    unit: row.unit.trim() || 'units',
  };
  const parsed = priceListRowSchema.safeParse(candidate);
  if (!parsed.success || row.needsReview) {
    return {
      ...row,
      line: lineNumber,
      needsReview: true,
      unit: PRICE_LIST_NEEDS_REVIEW_UNIT,
      error: row.error ?? 'Needs review',
    };
  }
  return {
    ...row,
    line: lineNumber,
    ...parsed.data,
    needsReview: false,
    error: undefined,
  };
}

const PRICE_LIST_DECIMAL_COST = /^\$?\d+[.,]\d{1,2}$/;
const PRICE_LIST_NUMERIC_CELL = /^\$?\d+([.,]\d{1,2})?$/;

function isPriceListSizeOrPackCell(cell: string): boolean {
  if (PRICE_LIST_DECIMAL_COST.test(cell)) return false;
  if (/^\d+$/.test(cell)) return true;
  if (/^\d+x\d+/i.test(cell)) return true;
  if (/^\d+(\.\d+)?\s*(lb|lbs|kg|oz|g|ml|l|lt)$/i.test(cell)) return true;
  if (/^\d+\/\d+$/.test(cell)) return true;
  return false;
}

/** Pick the unit-price cell by position. A later decimal wins only after a size/pack token. */
export function findPriceListExtractedCostIndex(cells: string[]): number {
  const numericIndexes: number[] = [];
  for (let index = 0; index < cells.length; index += 1) {
    if (PRICE_LIST_NUMERIC_CELL.test(cells[index] ?? '')) numericIndexes.push(index);
  }
  if (numericIndexes.length === 0) return -1;
  const firstIndex = numericIndexes[0]!;
  const firstCell = cells[firstIndex] ?? '';
  if (PRICE_LIST_DECIMAL_COST.test(firstCell) && !isPriceListSizeOrPackCell(firstCell)) {
    return firstIndex;
  }
  for (const index of numericIndexes) {
    if (index === firstIndex) continue;
    if (PRICE_LIST_DECIMAL_COST.test(cells[index] ?? '')) return index;
  }
  return firstIndex;
}

function resolveExtractedPriceListUnit(after: string[]): { unit: string; packDescription: string | null } {
  const trailing = after[after.length - 1] ?? '';
  if (/^[A-Za-z]{2,24}$/.test(trailing)) {
    const unit = after.pop()!;
    return { unit, packDescription: after.length > 0 ? after.join(' ') : null };
  }
  return {
    unit: PRICE_LIST_LAYOUT_DEFAULT_UNIT,
    packDescription: after.length > 0 ? after.join(' ') : null,
  };
}

/** Parse supplier price list tables from text extracted from a digital PDF. */
export function parsePriceListFromExtractedText(text: string): PdfParsedPriceListRow[] {
  const normalized = text.replace(/\r/g, '');
  const csvLike = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (csvLike.some((line) => line.includes(',') && /sku|product|cost|unit/i.test(line))) {
    const rows = parsePriceListCsv(csvLike.join('\n'));
    return rows.map((row, index) =>
      finalizePdfRow(
        {
          ...row,
          needsReview: Boolean(row.error),
          error: row.error ? row.error : undefined,
        },
        row.line || index + 1
      )
    );
  }
  const rows: PdfParsedPriceListRow[] = [];
  let lineNumber = 0;
  for (const rawLine of csvLike) {
    if (!/[\d]/.test(rawLine) || !/[A-Za-z]/.test(rawLine)) continue;
    const cells = rawLine.split(/\s{2,}|\t+/).map((cell) => cell.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const costIndex = findPriceListExtractedCostIndex(cells);
    if (costIndex < 0) continue;
    const costCell = cells[costIndex]!;
    const unitCost = Number(costCell.replace(/[^0-9.-]/g, '').replace(',', '.'));
    const nameCells = cells.slice(0, costIndex).filter((cell) => !/^sku$/i.test(cell));
    const rawName = nameCells.join(' ').trim();
    const after = cells.slice(costIndex + 1);
    const { unit, packDescription } = resolveExtractedPriceListUnit(after);
    const supplierSku =
      nameCells.length > 1 && /^[A-Z0-9-]{2,32}$/i.test(nameCells[0] ?? '') ? nameCells[0]! : null;
    lineNumber += 1;
    rows.push(
      finalizePdfRow(
        {
          line: lineNumber,
          supplierSku,
          rawName,
          packDescription,
          unitCost,
          unit,
        },
        lineNumber
      )
    );
  }
  return rows;
}

function mapOcrLinesToPriceRows(lines: InvoiceLineItemExtract[]): PdfParsedPriceListRow[] {
  const rows: PdfParsedPriceListRow[] = [];
  let lineNumber = 0;
  for (const line of lines) {
    lineNumber += 1;
    const rawName = line.name?.trim() || `Unread line ${lineNumber}`;
    const packDescription =
      line.casePackSize && line.casePackSize > 0
        ? `${line.casePackSize} ${line.subUnit || line.unit}`.trim()
        : null;
    const unitCost = Number.isFinite(line.unitCost) ? line.unitCost : Number.NaN;
    rows.push(
      finalizePdfRow(
        {
          line: lineNumber,
          supplierSku: line.supplierCode?.trim() || null,
          rawName,
          packDescription,
          unitCost,
          unit: line.subUnit || line.unit || 'units',
          needsReview: ocrLineNeedsReview(line),
          error: ocrLineNeedsReview(line) ? 'Needs review' : undefined,
        },
        lineNumber
      )
    );
  }
  return rows;
}

export async function runPriceListOcrWithTimeout(
  base64: string,
  mimeType: string,
  options?: { ocr?: PriceListOcrRunner; timeoutMs?: number; signal?: AbortSignal }
): Promise<Awaited<ReturnType<PriceListOcrRunner>>> {
  const ocr = options?.ocr ?? processInvoiceOcr;
  const timeoutMs = options?.timeoutMs ?? PRICE_LIST_OCR_TIMEOUT_MS;
  const controller = new AbortController();
  const parent = options?.signal;
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onParentAbort, { once: true });
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      ocr(base64, mimeType),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new PriceListOcrTimeoutError());
        }, timeoutMs);
        controller.signal.addEventListener(
          'abort',
          () => {
            if (!timer) return;
            clearTimeout(timer);
          },
          { once: true }
        );
      }),
    ]);
    return result;
  } finally {
    if (timer) clearTimeout(timer);
    if (parent) parent.removeEventListener('abort', onParentAbort);
  }
}

export async function parsePriceListPdfBuffer(
  buffer: Buffer,
  options?: { ocr?: PriceListOcrRunner; ocrTimeoutMs?: number }
): Promise<{ rows: PdfParsedPriceListRow[]; byteLength: number }> {
  assertPriceListPdfBuffer(buffer);
  const { pages, text, pageCount } = await extractPriceListPdfPages(buffer);
  if (!priceListPdfLooksScanned(text, pageCount)) {
    const layoutRows = parsePriceListPdfLayout(pages).map((row, index) =>
      finalizePdfRow(
        {
          ...row,
          needsReview: Boolean(row.error),
          error: row.error,
        },
        row.line || index + 1
      )
    );
    if (layoutRows.length > 0) {
      const sparseLayout = priceListPdfDigitalExtractionInsufficient(text, pageCount, layoutRows.length);
      if (!sparseLayout) {
        return { rows: layoutRows, byteLength: buffer.byteLength };
      }
    }
    const rows = parsePriceListFromExtractedText(text);
    const sparse = priceListPdfDigitalExtractionInsufficient(text, pageCount, rows.length);
    if (rows.length > 0 && !sparse) {
      return { rows, byteLength: buffer.byteLength };
    }
  }
  const scanned = await runPriceListOcrWithTimeout(buffer.toString('base64'), 'application/pdf', {
    ocr: options?.ocr,
    timeoutMs: options?.ocrTimeoutMs,
  });
  const rows = mapOcrLinesToPriceRows(scanned.lineItems);
  if (rows.length === 0) {
    throw new Error('No price list lines could be read from this PDF.');
  }
  return { rows, byteLength: buffer.byteLength };
}

export function priceListRowNeedsReview(row: { unit: string }): boolean {
  return row.unit === PRICE_LIST_NEEDS_REVIEW_UNIT;
}

export function priceListSourceUsesReviewFlow(
  sourceFileName: string,
  lines: ReadonlyArray<{ unit: string }>
): boolean {
  const lower = sourceFileName.toLowerCase();
  if (lower.includes('.pdf')) return true;
  if (/\.(jpe?g|png|webp)/.test(lower)) return true;
  return lines.some((line) => priceListRowNeedsReview(line));
}

export async function parsePriceListImageBuffer(
  buffer: Buffer,
  options?: { ocr?: PriceListOcrRunner; ocrTimeoutMs?: number }
): Promise<{ rows: PdfParsedPriceListRow[]; byteLength: number }> {
  assertPriceListImageBuffer(buffer);
  const scanned = await runPriceListOcrWithTimeout(buffer.toString('base64'), imageMimeType(buffer), {
    ocr: options?.ocr,
    timeoutMs: options?.ocrTimeoutMs,
  });
  const rows = mapOcrLinesToPriceRows(scanned.lineItems);
  if (rows.length === 0) {
    throw new Error('No price list lines could be read from this image.');
  }
  return { rows, byteLength: buffer.byteLength };
}

export function validatePriceListLineEdit(input: {
  rawName: string;
  supplierSku?: string | null;
  packDescription?: string | null;
  unitCost: number;
  unit: string;
}): { ok: true; row: z.infer<typeof priceListRowSchema> } | { ok: false; error: string } {
  const parsed = priceListRowSchema.safeParse({
    rawName: input.rawName,
    supplierSku: input.supplierSku ?? null,
    packDescription: input.packDescription ?? null,
    unitCost: input.unitCost,
    unit: input.unit,
  });
  if (!parsed.success) {
    return { ok: false, error: 'Line still needs review.' };
  }
  if (parsed.data.unit === PRICE_LIST_NEEDS_REVIEW_UNIT) {
    return { ok: false, error: 'Line still needs review.' };
  }
  return { ok: true, row: parsed.data };
}