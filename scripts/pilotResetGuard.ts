/**
 * Fail-closed env checks for the pilot database reset script.
 * No database or Prisma imports — safe to unit test without server-only.
 */

export class PilotResetGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PilotResetGuardError';
  }
}

export function parseDatabaseUrl(
  databaseUrl: string | undefined,
): { host: string; database: string } | null {
  if (!databaseUrl?.trim()) return null;
  try {
    const normalized = databaseUrl.replace(/^postgres:\/\//, 'postgresql://');
    const url = new URL(normalized);
    const database = url.pathname.replace(/^\//, '').split('?')[0] ?? '';
    if (!url.hostname || !database) return null;
    return { host: url.hostname, database };
  } catch {
    return null;
  }
}

export type PilotResetEnvInput = {
  ALLOW_PILOT_RESET?: string;
  PILOT_RESET_TARGET_DB?: string;
  DATABASE_URL?: string;
  NODE_ENV?: string;
  ALLOW_PRODUCTION_PILOT_RESET?: string;
};

export function validatePilotResetEnv(
  env: PilotResetEnvInput = process.env,
): void {
  if (env.ALLOW_PILOT_RESET !== 'CONFIRM') {
    throw new PilotResetGuardError(
      'Pilot reset refused: set ALLOW_PILOT_RESET=CONFIRM',
    );
  }

  const target = env.PILOT_RESET_TARGET_DB?.trim();
  if (!target) {
    throw new PilotResetGuardError(
      'Pilot reset refused: set PILOT_RESET_TARGET_DB to the DATABASE_URL host or database name',
    );
  }

  const parsed = parseDatabaseUrl(env.DATABASE_URL);
  if (!parsed) {
    throw new PilotResetGuardError(
      'Pilot reset refused: DATABASE_URL is missing or invalid',
    );
  }

  const targetNorm = target.toLowerCase();
  const matchesHost = targetNorm === parsed.host.toLowerCase();
  const matchesDb = targetNorm === parsed.database.toLowerCase();
  if (!matchesHost && !matchesDb) {
    throw new PilotResetGuardError(
      `Pilot reset refused: PILOT_RESET_TARGET_DB "${target}" does not match DATABASE_URL host (${parsed.host}) or database (${parsed.database})`,
    );
  }

  if (
    env.NODE_ENV?.toLowerCase() === 'production' &&
    env.ALLOW_PRODUCTION_PILOT_RESET !== 'YES_I_BACKED_UP_DB'
  ) {
    throw new PilotResetGuardError(
      'Pilot reset refused in production: set ALLOW_PRODUCTION_PILOT_RESET=YES_I_BACKED_UP_DB after backing up the database',
    );
  }
}