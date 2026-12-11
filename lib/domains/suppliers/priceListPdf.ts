import { z } from 'zod';
import { invoicePdfPageCount, invoicePhotoKind } from '@/lib/domains/ai/invoiceScan';
import { processInvoiceOcr } from '@/lib/domains/ai/gemini';
import type { ParsedPriceListRow } from '@/lib/domains/suppliers/priceListParse';
import {
  parsePriceListCsv,
  PRICE_LIST_NEEDS_REVIEW_UNIT,
} from '@/lib/domains/suppliers/priceListParse';

export const PRICE_LIST_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const PRICE_LIST_PDF_MAX_PAGES = 20;
export { PRICE_LIST_NEEDS_REVIEW_UNIT };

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

export async function extractTextFromPriceListPdf(buffer: Buffer): Promise<{ text: string; pageCount: number }> {
  assertPriceListPdfBuffer(buffer);
  const doc = await openPdfDocument(new Uint8Array(buffer));
  try {
    if (doc.numPages > PRICE_LIST_PDF_MAX_PAGES) {
      throw new Error(priceListPdfTooManyPagesMessage());
    }
    if (doc.numPages < 1) {
      throw new Error('This PDF has no pages.');
    }
    const chunks: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const line = content.items
        .map((item) => ('str' in item ? item.str : '') ?? '')
        .join(' ');
      chunks.push(line);
    }
    return { text: chunks.join('\n'), pageCount: doc.numPages };
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

export function priceListPdfLooksScanned(text: string, pageCount: number): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < Math.max(24, pageCount * 32)) return true;
  const letters = compact.replace(/[^A-Za-z0-9]/g, '').length;
  return letters < pageCount * 20;
}

function finalizeParsedRow(row: ParsedPriceListRow, lineNumber: number): ParsedPriceListRow {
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
    error: row.error,
  };
}

/** Parse supplier price list tables from text extracted from a digital PDF. */
export function parsePriceListFromExtractedText(text: string): ParsedPriceListRow[] {
  const normalized = text.replace(/\r/g, '');
  const csvLike = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (csvLike.some((line) => line.includes(',') && /sku|product|cost|unit/i.test(line))) {
    const rows = parsePriceListCsv(csvLike.join('\n'));
    return rows.map((row, index) => finalizeParsedRow(row, row.line || index + 1));
  }
  const rows: ParsedPriceListRow[] = [];
  let lineNumber = 0;
  for (const rawLine of csvLike) {
    if (!/[\d]/.test(rawLine) || !/[A-Za-z]/.test(rawLine)) continue;
    const cells = rawLine.split(/\s{2,}|\t+/).map((cell) => cell.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const costCell = cells.find((cell) => /^\$?\d+([.,]\d{1,2})?$/.test(cell));
    if (!costCell) continue;
    const unitCost = Number(costCell.replace(/[^0-9.-]/g, '').replace(',', '.'));
    const costIndex = cells.indexOf(costCell);
    const nameCells = cells.slice(0, costIndex).filter((cell) => !/^sku$/i.test(cell));
    const rawName = nameCells.join(' ').trim();
    const after = cells.slice(costIndex + 1);
    const unit = after[after.length - 1]?.match(/^[A-Za-z]{2,24}$/) ? after.pop()! : 'units';
    const packDescription = after.length > 0 ? after.join(' ') : null;
    const supplierSku =
      nameCells.length > 1 && /^[A-Z0-9-]{2,32}$/i.test(nameCells[0] ?? '') ? nameCells[0]! : null;
    lineNumber += 1;
    rows.push(
      finalizeParsedRow(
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

function mapOcrLinesToPriceRows(
  lines: Awaited<ReturnType<PriceListOcrRunner>>['lineItems']
): ParsedPriceListRow[] {
  const rows: ParsedPriceListRow[] = [];
  let lineNumber = 0;
  for (const line of lines) {
    if (!line.name?.trim()) continue;
    lineNumber += 1;
    const packDescription =
      line.casePackSize && line.casePackSize > 0
        ? `${line.casePackSize} ${line.subUnit || line.unit}`.trim()
        : null;
    rows.push(
      finalizeParsedRow(
        {
          line: lineNumber,
          supplierSku: null,
          rawName: line.name.trim(),
          packDescription,
          unitCost: line.unitCost,
          unit: line.subUnit || line.unit || 'units',
          needsReview: Boolean(line.needsManualReview),
        },
        lineNumber
      )
    );
  }
  return rows;
}

export async function parsePriceListPdfBuffer(
  buffer: Buffer,
  options?: { ocr?: PriceListOcrRunner }
): Promise<{ rows: ParsedPriceListRow[]; byteLength: number }> {
  assertPriceListPdfBuffer(buffer);
  const { text, pageCount } = await extractTextFromPriceListPdf(buffer);
  if (!priceListPdfLooksScanned(text, pageCount)) {
    const rows = parsePriceListFromExtractedText(text);
    if (rows.length > 0) {
      return { rows, byteLength: buffer.byteLength };
    }
  }
  const ocr = options?.ocr ?? processInvoiceOcr;
  const scanned = await ocr(buffer.toString('base64'), 'application/pdf');
  const rows = mapOcrLinesToPriceRows(scanned.lineItems);
  if (rows.length === 0) {
    throw new Error('No price list lines could be read from this PDF.');
  }
  return { rows, byteLength: buffer.byteLength };
}

export function priceListRowNeedsReview(row: {
  unit: string;
  error?: string;
  needsReview?: boolean;
}): boolean {
  return row.unit === PRICE_LIST_NEEDS_REVIEW_UNIT || Boolean(row.needsReview) || Boolean(row.error);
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