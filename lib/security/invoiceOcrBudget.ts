/**
 * Invoice OCR page budget (H1) and bounded JSON body reader (M5).
 *
 * Limitation: counters live in memory per server instance (like lib/security/rateLimit.ts).
 * A durable cross-instance ceiling belongs in Sprint C (ai_scan_events). Use Gemini/GCP quota
 * alerts as the operational backstop.
 */
import { NextResponse } from 'next/server';
import { INVOICE_PDF_MAX_PAGES, INVOICE_PHOTO_MAX_BYTES } from '@/lib/domains/ai/invoiceScan';

export const INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE =
  Math.ceil((INVOICE_PHOTO_MAX_BYTES * 4) / 3) + 64;

export const INVOICE_OCR_IMAGE_PAGE_MAX_BASE64_CHARS = 2_000_000;

export const INVOICE_OCR_MAX_REQUEST_BYTES =
  INVOICE_PDF_MAX_PAGES * INVOICE_OCR_IMAGE_PAGE_MAX_BASE64_CHARS + 256 * 1024;

const USER_MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const PRUNE_OLDER_THAN_MS = DAY_MS;
const MAX_USER_KEYS = 2_000;

export class InvoiceOcrBodyTooLargeError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
    this.name = 'InvoiceOcrBodyTooLargeError';
    this.maxBytes = maxBytes;
  }
}

export async function readBoundedJsonBody(
  req: Pick<Request, 'headers' | 'body'>,
  maxBytes: number = INVOICE_OCR_MAX_REQUEST_BYTES
): Promise<unknown> {
  const contentLength = req.headers.get('content-length');
  if (contentLength != null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new InvoiceOcrBodyTooLargeError(maxBytes);
    }
  }

  const body = req.body;
  if (body == null) {
    return JSON.parse('');
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          throw new InvoiceOcrBodyTooLargeError(maxBytes);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder('utf-8').decode(merged);
  return JSON.parse(text);
}

export interface InvoiceOcrBudgetLimits {
  userPerMinute: number;
  userPerDay: number;
  storePerDay: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) return fallback;
  return n;
}

export function invoiceOcrBudgetLimits(
  env: Record<string, string | undefined> = process.env
): InvoiceOcrBudgetLimits {
  return {
    userPerMinute: parsePositiveInt(env.INVOICE_OCR_MAX_PAGES_PER_USER_MIN, 40),
    userPerDay: parsePositiveInt(env.INVOICE_OCR_MAX_PAGES_PER_USER_DAY, 400),
    storePerDay: parsePositiveInt(env.INVOICE_OCR_MAX_PAGES_STORE_DAY, 1500),
  };
}

export type InvoiceOcrBudgetScope = 'user_minute' | 'user_day' | 'store_day';
export type InvoiceOcrBudgetResult =
  | { ok: true }
  | { ok: false; scope: InvoiceOcrBudgetScope; retryAfterSec: number };

type WindowLog = { entries: Array<{ at: number; pages: number }> };

const userWindows = new Map<string, { minute: WindowLog; day: WindowLog; lastTouched: number }>();
const storeDay: WindowLog = { entries: [] };

function pruneLog(log: WindowLog, nowMs: number): void {
  const cutoff = nowMs - PRUNE_OLDER_THAN_MS;
  log.entries = log.entries.filter((entry) => entry.at >= cutoff);
}

function sumInWindow(log: WindowLog, nowMs: number, windowMs: number): number {
  const cutoff = nowMs - windowMs;
  let sum = 0;
  for (const entry of log.entries) {
    if (entry.at >= cutoff) sum += entry.pages;
  }
  return sum;
}

function retryAfterSeconds(
  log: WindowLog,
  nowMs: number,
  windowMs: number,
  limit: number,
  pages: number
): number {
  if (pages > limit) return Math.ceil(windowMs / 1000);
  const cutoff = nowMs - windowMs;
  const inWindow = log.entries
    .filter((entry) => entry.at >= cutoff)
    .sort((a, b) => a.at - b.at);
  let running = inWindow.reduce((acc, entry) => acc + entry.pages, 0);
  if (running + pages <= limit) return 1;
  for (const entry of inWindow) {
    running -= entry.pages;
    const afterExpire = running + pages;
    if (afterExpire <= limit) {
      const waitMs = entry.at + windowMs - nowMs;
      return Math.max(1, Math.ceil(waitMs / 1000));
    }
  }
  return Math.max(1, Math.ceil(windowMs / 1000));
}

function wouldExceed(log: WindowLog, nowMs: number, windowMs: number, limit: number, pages: number): boolean {
  return sumInWindow(log, nowMs, windowMs) + pages > limit;
}

function evictUsersIfNeeded(): void {
  if (userWindows.size <= MAX_USER_KEYS) return;
  let oldestKey: string | null = null;
  let oldestTouch = Infinity;
  for (const [key, value] of userWindows) {
    if (value.lastTouched < oldestTouch) {
      oldestTouch = value.lastTouched;
      oldestKey = key;
    }
  }
  if (oldestKey) userWindows.delete(oldestKey);
}

function getUser(actorId: string, nowMs: number) {
  let row = userWindows.get(actorId);
  if (!row) {
    row = { minute: { entries: [] }, day: { entries: [] }, lastTouched: nowMs };
    userWindows.set(actorId, row);
  }
  row.lastTouched = nowMs;
  pruneLog(row.minute, nowMs);
  pruneLog(row.day, nowMs);
  pruneLog(storeDay, nowMs);
  evictUsersIfNeeded();
  return row;
}

export function resetInvoiceOcrBudget(): void {
  userWindows.clear();
  storeDay.entries = [];
}

export function consumeInvoiceOcrPages(input: {
  actorId: string;
  pages: number;
  nowMs?: number;
  limits?: InvoiceOcrBudgetLimits;
}): InvoiceOcrBudgetResult {
  const pages = input.pages;
  if (!Number.isFinite(pages) || !Number.isInteger(pages) || pages < 1) {
    return { ok: true };
  }

  const nowMs = input.nowMs ?? Date.now();
  const limits = input.limits ?? invoiceOcrBudgetLimits();
  const user = getUser(input.actorId, nowMs);

  if (wouldExceed(user.minute, nowMs, USER_MINUTE_MS, limits.userPerMinute, pages)) {
    return {
      ok: false,
      scope: 'user_minute',
      retryAfterSec: retryAfterSeconds(user.minute, nowMs, USER_MINUTE_MS, limits.userPerMinute, pages),
    };
  }
  if (wouldExceed(user.day, nowMs, DAY_MS, limits.userPerDay, pages)) {
    return {
      ok: false,
      scope: 'user_day',
      retryAfterSec: retryAfterSeconds(user.day, nowMs, DAY_MS, limits.userPerDay, pages),
    };
  }
  if (wouldExceed(storeDay, nowMs, DAY_MS, limits.storePerDay, pages)) {
    return {
      ok: false,
      scope: 'store_day',
      retryAfterSec: retryAfterSeconds(storeDay, nowMs, DAY_MS, limits.storePerDay, pages),
    };
  }

  const entry = { at: nowMs, pages };
  user.minute.entries.push(entry);
  user.day.entries.push(entry);
  storeDay.entries.push(entry);
  return { ok: true };
}

export function invoiceOcrScanPagesToCharge(rawBody: unknown): number {
  if (rawBody == null || typeof rawBody !== 'object') return 0;
  const body = rawBody as Record<string, unknown>;
  if (body.undoDedupe === true) return 0;
  if (body.retryPage === true) return 1;
  if (body.resolveDraft === true || body.confirmCommit === true) return 0;
  const pages = body.pages;
  if (!Array.isArray(pages)) return 0;
  let count = 0;
  for (const page of pages) {
    if (count >= INVOICE_PDF_MAX_PAGES) break;
    if (page && typeof page === 'object' && !Array.isArray(page)) {
      const image = (page as { imageBase64?: unknown }).imageBase64;
      if (typeof image === 'string' && image.trim().length > 0) count += 1;
    }
  }
  return count;
}

export function invoiceOcrBudgetResponse(
  result: Extract<InvoiceOcrBudgetResult, { ok: false }>
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'The invoice reader is busy. Wait a moment and try again.',
      code: 'OCR_BUDGET_EXCEEDED',
      scope: result.scope,
    },
    {
      status: 429,
      headers: { 'Retry-After': String(result.retryAfterSec) },
    }
  );
}