import fs from 'node:fs';
import path from 'node:path';

/**
 * Load `.env.test` for `npm test`. Never reads `.env` / `.env.local`.
 * Locally, DATABASE_URL/DIRECT_URL from `.env.test` always win over shell `.env`.
 * In CI, keep workflow URLs when they already pass the loopback + test/ci/scratch guard.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const CI_DB_TOKEN = /(^|[_-])ci($|[_-])/;

function isSafeTestDatabaseUrl(databaseUrl) {
  if (!databaseUrl?.trim()) return true;
  try {
    const normalized = databaseUrl.replace(/^postgres:\/\//, 'postgresql://');
    const url = new URL(normalized);
    const database = url.pathname.replace(/^\//, '').split('?')[0] ?? '';
    if (!url.hostname || !database) return false;
    const host = url.hostname.toLowerCase();
    const db = database.toLowerCase();
    if (!LOCAL_HOSTS.has(host)) return false;
    return db.includes('test') || CI_DB_TOKEN.test(db) || db.includes('scratch');
  } catch {
    return false;
  }
}

function shouldForceTestDbKey(key) {
  const existing = process.env[key]?.trim();
  if (process.env.CI === 'true' && existing && isSafeTestDatabaseUrl(existing)) {
    return false;
  }
  return key === 'DATABASE_URL' || key === 'DIRECT_URL';
}

const envPath = path.resolve(process.cwd(), '.env.test');
if (!fs.existsSync(envPath)) {
  console.warn('[freshloop test] Missing .env.test — DATABASE_URL must be set safely or left unset.');
} else {
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    const forceTestDb = shouldForceTestDbKey(key);
    if (forceTestDb || !process.env[key]) {
      process.env[key] = value;
    }
  }
}