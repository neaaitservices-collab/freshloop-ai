/**
 * Fail-closed checks so `npm test` never uses a remote or non-test database.
 */
import { parseDatabaseUrl } from '@/scripts/pilotResetGuard';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const CI_DB_TOKEN = /(^|[_-])ci($|[_-])/;

export const FRESHLOOP_CI_DATABASE = 'freshloop_ci';

export function isSafeTestDatabaseUrl(databaseUrl: string | undefined): boolean {
  if (!databaseUrl?.trim()) return true;
  const parsed = parseDatabaseUrl(databaseUrl);
  if (!parsed) return false;
  const host = parsed.host.toLowerCase();
  const db = parsed.database.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) return false;
  return db.includes('test') || CI_DB_TOKEN.test(db) || db.includes('scratch');
}

export function assertSafeTestDatabaseForRun(): void {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return;
  if (isSafeTestDatabaseUrl(databaseUrl)) return;
  const parsed = parseDatabaseUrl(databaseUrl);
  const host = parsed?.host ?? '(invalid)';
  const database = parsed?.database ?? '(invalid)';
  console.error(
    '[freshloop test] Refusing to run: DATABASE_URL must use localhost/127.0.0.1/::1 and a database name containing test, ci, or scratch.',
  );
  console.error(`[freshloop test] Got host=${host} database=${database}`);
  process.exit(1);
}

export function isCiTestRun(): boolean {
  return process.env.CI === 'true';
}

export function catalogMergeIntegrationSkip(): boolean {
  const hasDb = canRunDbIntegrationTests();
  if (isCiTestRun()) return false;
  return !hasDb;
}

export async function connectIntegrationDbOrSkip(
  connect: () => Promise<unknown>,
  skip: (message?: string) => void,
): Promise<void> {
  try {
    await connect();
  } catch (error) {
    if (isCiTestRun()) {
      throw error;
    }
    skip('Database unreachable.');
  }
}

export function canRunDbIntegrationTests(
  databaseUrl: string | undefined = process.env.DATABASE_URL,
  dbTestsFlag: string | undefined = process.env.FRESHLOOP_DB_TESTS,
): boolean {
  if (dbTestsFlag === '0') return false;
  if (!databaseUrl?.trim()) return false;
  return isSafeTestDatabaseUrl(databaseUrl);
}

/** CI job uses postgres service `freshloop_ci` only. */
export function isFreshloopCiTestDatabase(
  databaseUrl: string | undefined,
  dbTestsFlag: string | undefined = process.env.FRESHLOOP_DB_TESTS,
): boolean {
  if (!canRunDbIntegrationTests(databaseUrl, dbTestsFlag)) return false;
  const parsed = parseDatabaseUrl(databaseUrl);
  return parsed?.database === FRESHLOOP_CI_DATABASE;
}

/** Local docker DB (e.g. freshloop_test), not the shared CI database. */
export function isIsolatedLocalTestDatabase(
  databaseUrl: string | undefined = process.env.DATABASE_URL,
  dbTestsFlag: string | undefined = process.env.FRESHLOOP_DB_TESTS,
): boolean {
  if (!canRunDbIntegrationTests(databaseUrl, dbTestsFlag)) return false;
  const parsed = parseDatabaseUrl(databaseUrl);
  if (!parsed) return false;
  return parsed.database !== FRESHLOOP_CI_DATABASE;
}