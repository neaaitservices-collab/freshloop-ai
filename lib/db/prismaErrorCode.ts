const PRISMA_CODE = /^P\d{4}$/;

/** Duck-typed Prisma known-request code (works across createRequire vs ESM client instances). */
export function prismaErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && PRISMA_CODE.test(code) ? code : null;
}