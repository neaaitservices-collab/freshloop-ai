import { INVOICE_OCR_RESPONSE_SCHEMA } from '@/lib/domains/ai/invoiceOcrResponseSchema';
import { invoicePageLinesMissing, type InvoicePageLineShape } from '@/lib/domains/receiving/invoicePageScan';

export const INVOICE_OCR_EMPTY_RETRY_MIN_REMAINING_MS = 12_000;
export const INVOICE_OCR_RETRY_MEDIA_RESOLUTION = 'MEDIA_RESOLUTION_HIGH';

export const INVOICE_OCR_EMPTY_RETRY_PROMPT_SUFFIX =
  'A previous read of this same page returned no line items. This page does have product rows, printed or handwritten. Read every row. If a row is hard to read, return your best reading with a low extractionConfidence instead of skipping it.';

export const invoiceOcrRetryGenerationExtras = {
  responseSchema: INVOICE_OCR_RESPONSE_SCHEMA,
  mediaResolution: INVOICE_OCR_RETRY_MEDIA_RESOLUTION,
} as const;

export function decideEmptyReadRetry(input: {
  parsed: unknown;
  attempt: number;
  nowMs: number;
  deadlineAtMs: number;
}):
  | { retry: true; reason: 'lines_missing' }
  | { retry: false; reason: 'has_lines' | 'not_an_object' | 'already_retried' | 'no_time' } {
  const { parsed, attempt, nowMs, deadlineAtMs } = input;
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { retry: false, reason: 'not_an_object' };
  }
  if (attempt >= 2) {
    return { retry: false, reason: 'already_retried' };
  }
  if (!invoicePageLinesMissing(parsed)) {
    return { retry: false, reason: 'has_lines' };
  }
  if (deadlineAtMs - nowMs < INVOICE_OCR_EMPTY_RETRY_MIN_REMAINING_MS) {
    return { retry: false, reason: 'no_time' };
  }
  return { retry: true, reason: 'lines_missing' };
}

export function pickBetterRead(first: unknown, second: unknown): unknown {
  if (!invoicePageLinesMissing(second)) return second;
  return first;
}

export function invoiceOcrAttemptLogLine(
  attempt: number,
  shape: InvoicePageLineShape | null,
  finishReason: string | null
): string {
  const resolution = attempt === 1 ? 'MEDIUM' : 'HIGH';
  const lineCount = shape?.lineCount ?? 0;
  const lineItemsIsArray = shape?.lineItemsIsArray ?? false;
  const keyCount = shape?.keyCount ?? 0;
  const finish = finishReason ?? 'null';
  return `read attempt=${attempt} resolution=${resolution} lineCount=${lineCount} lineItemsIsArray=${lineItemsIsArray} keyCount=${keyCount} finish=${finish}`;
}