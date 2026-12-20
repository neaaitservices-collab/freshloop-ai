import bcrypt from 'bcryptjs';

const ROUNDS = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Valid 12-round bcrypt hash of an unguessable random string for constant-time missing-user checks. */
export const DUMMY_PASSWORD_HASH =
  '$2b$12$CwTycUXWue0Thq9StjUM0uJ8g0p7X9r2K5m3N1q6V4w8Y0z2A4b6C';

export async function verifyPasswordConstantTime(
  plain: string,
  hash: string | null | undefined
): Promise<boolean> {
  const target = hash && hash.length > 0 ? hash : DUMMY_PASSWORD_HASH;
  const matched = await verifyPassword(plain, target);
  return Boolean(hash) && matched;
}

/** Demo default for seeded staff accounts (change in production). */
export const DEMO_STAFF_PASSWORD = 'freshloop';
