import { NextResponse } from 'next/server';

type Bucket = { count: number; resetAt: number };

const store = new Map<string, Bucket>();

/** Default mutation window (1 minute). */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** Periodic sweep interval and hard cap so stale keys cannot grow unbounded. */
export const RATE_LIMIT_PRUNE_INTERVAL_MS = 60_000;
export const RATE_LIMIT_MAX_KEYS = 10_000;

let lastPrunedAt = 0;

/**
 * Tighter per-route caps for ledger ingest, POS, and AI-heavy handlers.
 * Best-effort in-memory (per server instance); pair with edge/WAF limits in production.
 */
export const HOT_PATH_RATE_LIMITS = {
  posWebhook: 60,
  invoiceOcr: 24,
  receivingPost: 36,
  voiceLogger: 24,
  inventoryMove: 60,
  inventoryLevelsPatch: 48,
} as const;

export type HotPathRateLimitId = keyof typeof HOT_PATH_RATE_LIMITS;

/** Deterministically remove expired buckets from the in-memory store. */
export function pruneExpiredRateLimits(now = Date.now()): number {
  let removed = 0;
  for (const [key, bucket] of store) {
    if (now >= bucket.resetAt) {
      store.delete(key);
      removed += 1;
    }
  }
  lastPrunedAt = now;
  return removed;
}

function enforceStoreBounds(now: number, maxKeys = RATE_LIMIT_MAX_KEYS): void {
  if (
    now < lastPrunedAt ||
    now - lastPrunedAt >= RATE_LIMIT_PRUNE_INTERVAL_MS ||
    store.size >= maxKeys
  ) {
    pruneExpiredRateLimits(now);
  }
  if (store.size >= maxKeys) {
    for (const oldestKey of store.keys()) {
      store.delete(oldestKey);
      if (store.size < maxKeys) break;
    }
  }
}

export function rateLimitStoreSize(): number {
  return store.size;
}

export function clearRateLimitStore(): void {
  store.clear();
  lastPrunedAt = 0;
}

/** Best-effort in-memory limiter (per server instance). Suitable for abuse prevention on hot mutations. */
/** True when the window is already exhausted. Does not count this request. */
export function isOverRateLimit(
  key: string,
  opts: { limit: number; windowMs: number }
): boolean {
  const bucket = store.get(key);
  if (!bucket) return false;
  if (Date.now() >= bucket.resetAt) {
    store.delete(key);
    return false;
  }
  return bucket.count >= opts.limit;
}

export function checkRateLimit(
  key: string,
  opts: { limit: number; windowMs: number }
): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  let bucket = store.get(key);
  if (!bucket || now >= bucket.resetAt) {
    if (bucket) {
      store.delete(key);
    }
    enforceStoreBounds(now);
    bucket = { count: 0, resetAt: now + opts.windowMs };
    store.set(key, bucket);
  } else if (now < lastPrunedAt || now - lastPrunedAt >= RATE_LIMIT_PRUNE_INTERVAL_MS) {
    pruneExpiredRateLimits(now);
  }
  bucket.count += 1;
  if (bucket.count > opts.limit) {
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { ok: true };
}

export function rateLimitResponse(retryAfterSec: number) {
  return NextResponse.json(
    { success: false, error: 'Too many requests. Please wait and try again.' },
    {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSec) },
    }
  );
}

export function assertMutationRateLimit(
  actorKey: string,
  routeId: string,
  limit: number,
  windowMs = RATE_LIMIT_WINDOW_MS
): NextResponse | null {
  const result = checkRateLimit(`${routeId}:${actorKey}`, { limit, windowMs });
  if (!result.ok) {
    return rateLimitResponse(result.retryAfterSec);
  }
  return null;
}

/** Stricter preset for high-impact routes (see HOT_PATH_RATE_LIMITS). */
export function assertHotPathRateLimit(
  actorKey: string,
  routeId: HotPathRateLimitId,
  windowMs = RATE_LIMIT_WINDOW_MS
): NextResponse | null {
  return assertMutationRateLimit(actorKey, routeId, HOT_PATH_RATE_LIMITS[routeId], windowMs);
}

/**
 * Last forwarded hop. A proxy that appends the connecting address puts the
 * client-supplied prefix first, so the first hop is not a stable key.
 * This Map is still per server process. A shared limiter is not configured.
 */
export function clientIpKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }
  return req.headers.get('x-real-ip')?.trim() ?? 'unknown';
}
