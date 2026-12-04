import { parseDatabaseUrl } from '@/scripts/pilotResetGuard';

const PRODUCTION_HOST_BLOCKLIST = new Set([
  'freshloop.ai',
  'www.freshloop.ai',
  'app.freshloop.ai',
  'freshloop-ai-zeta.vercel.app',
]);

export class E2eGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'E2eGuardError';
  }
}

function productionHostBlocklist(): Set<string> {
  const blocked = new Set(PRODUCTION_HOST_BLOCKLIST);
  for (const host of (process.env.FRESHLOOP_PROD_HOSTS ?? '').split(',')) {
    const trimmed = host.trim().toLowerCase();
    if (trimmed) blocked.add(trimmed);
  }
  return blocked;
}

function parseAllowHostsEnv(raw: string | undefined): Set<string> {
  const allowed = new Set<string>();
  for (const host of (raw ?? '').split(',')) {
    const trimmed = host.trim().toLowerCase();
    if (trimmed) allowed.add(trimmed);
  }
  return allowed;
}

const CI_DB_TOKEN = /(^|[_-])ci($|[_-])/;

export function databaseLooksLikeTestTarget(database: string, host: string): boolean {
  const db = database.toLowerCase();
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (
    db.includes('test') ||
    CI_DB_TOKEN.test(db) ||
    db.includes('pilot') ||
    db.includes('scratch')
  ) {
    return true;
  }
  const allow = process.env.FRESHLOOP_E2E_ALLOW_DB?.trim().toLowerCase();
  if (allow && (allow === db || allow === h)) return true;
  return false;
}

/** True for localhost scratch DBs and CI/pilot names — used by guarded integration tests. */
export function isE2eOrTestDatabase(databaseUrl = process.env.DATABASE_URL): boolean {
  if (process.env.FRESHLOOP_DB_TESTS === '0') return false;
  const parsed = parseDatabaseUrl(databaseUrl);
  if (!parsed) return false;
  return databaseLooksLikeTestTarget(parsed.database, parsed.host);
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

function isLocalBaseHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Local dev or explicitly allowlisted preview hosts only. */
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
  const hostname = url.hostname.toLowerCase();
  if (productionHostBlocklist().has(hostname)) {
    throw new E2eGuardError(`Refusing E2E against blocked host ${url.hostname}.`);
  }
  const allowedHost =
    isLocalBaseHostname(hostname) || parseAllowHostsEnv(process.env.FRESHLOOP_E2E_ALLOW_HOSTS).has(hostname);
  if (!allowedHost) {
    throw new E2eGuardError(
      `FRESHLOOP_E2E_BASE_URL host "${url.hostname}" must be localhost or listed in FRESHLOOP_E2E_ALLOW_HOSTS.`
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