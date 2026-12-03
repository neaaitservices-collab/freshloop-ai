import { parseDatabaseUrl } from '@/scripts/pilotResetGuard';

/** Hostnames that must never run confirmCommit E2E against production. */
const PRODUCTION_HOST_BLOCKLIST = new Set(['freshloop.ai', 'www.freshloop.ai', 'app.freshloop.ai']);

export class E2eGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'E2eGuardError';
  }
}

function databaseLooksLikeTestTarget(database: string, host: string): boolean {
  const db = database.toLowerCase();
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (db.includes('test') || db.includes('ci') || db.includes('pilot') || db.includes('scratch')) {
    return true;
  }
  const allow = process.env.FRESHLOOP_E2E_ALLOW_DB?.trim().toLowerCase();
  if (allow && (allow === db || allow === h)) return true;
  return false;
}

/** Fail closed unless FRESHLOOP_E2E=1 and DATABASE_URL points at an allowed test/pilot DB. */
export function assertE2eDatabaseAllowed(databaseUrl = process.env.DATABASE_URL): void {
  if (process.env.FRESHLOOP_E2E !== '1') {
    throw new E2eGuardError('Set FRESHLOOP_E2E=1 to run browser OCR confirm tests.');
  }
  const parsed = parseDatabaseUrl(databaseUrl);
  if (!parsed) {
    throw new E2eGuardError('DATABASE_URL is missing or invalid for E2E.');
  }
  if (!databaseLooksLikeTestTarget(parsed.database, parsed.host)) {
    throw new E2eGuardError(
      `DATABASE_URL host "${parsed.host}" / database "${parsed.database}" is not an allowed E2E target.`
    );
  }
}

/** Preview or local only — never production marketing domains. */
export function assertE2eBaseUrlAllowed(baseUrl = process.env.FRESHLOOP_E2E_BASE_URL): void {
  if (process.env.FRESHLOOP_E2E !== '1') {
    throw new E2eGuardError('Set FRESHLOOP_E2E=1 to run browser OCR confirm tests.');
  }
  const raw = baseUrl?.trim();
  if (!raw) {
    throw new E2eGuardError('Set FRESHLOOP_E2E_BASE_URL to the Vercel preview URL (or http://localhost:3000).');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new E2eGuardError('FRESHLOOP_E2E_BASE_URL is not a valid URL.');
  }
  if (PRODUCTION_HOST_BLOCKLIST.has(url.hostname.toLowerCase())) {
    throw new E2eGuardError(`Refusing E2E against production host ${url.hostname}.`);
  }
  const allowedHost =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname.endsWith('.vercel.app') ||
    process.env.FRESHLOOP_E2E_ALLOW_HOST?.trim() === url.hostname;
  if (!allowedHost) {
    throw new E2eGuardError(
      `FRESHLOOP_E2E_BASE_URL host "${url.hostname}" must be localhost or a *.vercel.app preview.`
    );
  }
}

export function assertE2eEnvironment(): void {
  assertE2eDatabaseAllowed();
  assertE2eBaseUrlAllowed();
}

/** API helpers and browser tests must not send confirmCommit on production or outside E2E. */
export function assertConfirmCommitE2eOnly(context: 'browser' | 'api' = 'browser'): void {
  if (process.env.FRESHLOOP_E2E === '1') {
    assertE2eDatabaseAllowed();
    return;
  }
  throw new E2eGuardError(
    `confirmCommit: true is only allowed during FRESHLOOP_E2E=1 ${context} runs on the test database.`
  );
}