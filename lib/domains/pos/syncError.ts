export const SQUARE_TOKEN_EXPIRY_WARNING_DAYS = 7;

const FALLBACK_SYNC_ERROR = 'Square sync failed.';
const MAX_SYNC_ERROR_LENGTH = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

const SECRET_REDACTIONS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /Bearer\s+[A-Za-z0-9._\-+=/]+/gi, replacement: 'Bearer [redacted]' },
  {
    pattern: /((?:access_token|refresh_token|client_secret|authorization)\s*[:=]\s*)(["']?)[^"',\s}&]+/gi,
    replacement: '$1$2[redacted]',
  },
  {
    pattern: /("(?:access_token|refresh_token|client_secret|authorization)"\s*:\s*")[^"]*(")/gi,
    replacement: '$1[redacted]$2',
  },
  { pattern: /\b(?:sq0atp|sq0csp|EAAA)[-_A-Za-z0-9]{8,}\b/g, replacement: '[redacted]' },
];

function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === 'string') return message;
  }
  if (error == null) return '';
  return String(error);
}

function stripStackTraces(message: string): string {
  return message
    .split(/\r?\n/)
    .filter((line) => !/^\s*at\s+/.test(line) && !/^\s*Caused by:/i.test(line))
    .join(' ');
}

function redactSecrets(message: string): string {
  let next = message;
  for (const { pattern, replacement } of SECRET_REDACTIONS) {
    next = next.replace(pattern, replacement);
  }
  return next;
}

/** Short, single-line, secret-safe Square sync error for persistence and UI. */
export function sanitizePosSyncError(error: unknown): string {
  const flattened = redactSecrets(stripStackTraces(extractErrorMessage(error)))
    .replace(/\s+/g, ' ')
    .trim();
  if (!flattened) return FALLBACK_SYNC_ERROR;
  if (flattened.length <= MAX_SYNC_ERROR_LENGTH) return flattened;
  return flattened.slice(0, MAX_SYNC_ERROR_LENGTH);
}

export function squareTokenExpiryState(
  tokenExpiresAt: Date | null | undefined,
  now: Date = new Date(),
  warningDays: number = SQUARE_TOKEN_EXPIRY_WARNING_DAYS
): { expired: boolean; expiringSoon: boolean } {
  if (tokenExpiresAt == null) {
    return { expired: false, expiringSoon: false };
  }
  const expiresAtMs = tokenExpiresAt.getTime();
  const nowMs = now.getTime();
  return {
    expired: expiresAtMs <= nowMs,
    expiringSoon: expiresAtMs - nowMs <= warningDays * DAY_MS,
  };
}
