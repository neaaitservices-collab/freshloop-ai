import fs from 'node:fs';
import path from 'node:path';

/**
 * Load `.env.test` for `npm test`. Never reads `.env` / `.env.local`.
 * Pre-set process env (e.g. CI) wins over file values.
 */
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
    const forceTestDb = key === 'DATABASE_URL' || key === 'DIRECT_URL';
    if (forceTestDb || !process.env[key]) {
      process.env[key] = value;
    }
  }
}