#!/usr/bin/env node
/**
 * Local PostgreSQL dump using DIRECT_URL (or DATABASE_URL) from `.env`.
 * Requires pg_dump matching server major version (Supabase 17 → postgresql@17).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, '..');

const PG_DUMP_CANDIDATES = [
  '/opt/homebrew/opt/postgresql@17/bin/pg_dump',
  '/usr/local/opt/postgresql@17/bin/pg_dump',
  'pg_dump',
];

function parseDotEnv(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function resolvePgDump() {
  for (const candidate of PG_DUMP_CANDIDATES) {
    if (candidate === 'pg_dump') {
      try {
        execFileSync('pg_dump', ['--version'], { stdio: 'pipe' });
        return 'pg_dump';
      } catch {
        continue;
      }
    }
    if (fs.existsSync(candidate)) return candidate;
  }
  console.error(
    'pg_dump not found. Install a client matching your Postgres major version, e.g.:\n  brew install postgresql@17',
  );
  process.exit(1);
}

function sanitizeLabel(raw) {
  const label = (raw ?? 'db-backup').trim() || 'db-backup';
  return label.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

const envPath = path.join(projectRoot, '.env');
if (!fs.existsSync(envPath)) {
  console.error('Missing .env in repo root');
  process.exit(1);
}

const envFile = parseDotEnv(fs.readFileSync(envPath, 'utf8'));
const dbUrl = envFile.DIRECT_URL?.trim() || envFile.DATABASE_URL?.trim();
if (!dbUrl) {
  console.error('Set DIRECT_URL (preferred) or DATABASE_URL in .env');
  process.exit(1);
}

const label = sanitizeLabel(process.argv[2] ?? process.env.BACKUP_LABEL);
const backupsDir = path.join(projectRoot, 'backups');
fs.mkdirSync(backupsDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = path.join(backupsDir, `${label}-${stamp}.sql`);
const pgDump = resolvePgDump();

try {
  execFileSync(pgDump, ['--no-owner', '--no-acl', '-f', backupPath, dbUrl], {
    stdio: 'inherit',
  });
} catch {
  console.error('pg_dump failed');
  process.exit(1);
}

const stat = fs.statSync(backupPath);
console.log(
  `Wrote ${path.relative(projectRoot, backupPath)} (${(stat.size / 1024 / 1024).toFixed(2)} MiB)`,
);