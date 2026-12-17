import { prisma } from '@/lib/db/prisma';

/** Stable slug so label-settings integration tests share one store they never delete. */
export const LABEL_SETTINGS_FIXTURE_STORE_SLUG = 'freshloop-ci-label-settings-fixture';

/**
 * Prisma errors from the createRequire client are not instanceof the ESM
 * PrismaClientKnownRequestError, so a code check is what CI actually sees.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 'P2002'
  );
}

export async function ensureLabelSettingsFixtureStore() {
  try {
    return await prisma.store.upsert({
      where: { slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG },
      update: {},
      create: {
        slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG,
        name: 'CI label settings fixture store',
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const found = await prisma.store.findUnique({
      where: { slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG },
    });
    if (!found) {
      throw error;
    }
    return found;
  }
}

/** One store-setting row for the fixture store. Left in place across runs. */
export async function ensureLabelSettingsFixtureSetting(storeId: string) {
  const existing = await prisma.storeSetting.findFirst({
    where: { storeId },
    orderBy: { updatedAt: 'desc' },
  });
  if (existing) return existing;

  try {
    return await prisma.storeSetting.create({
      data: {
        storeId,
        storeName: 'CI label settings fixture',
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const found = await prisma.storeSetting.findFirst({
      where: { storeId },
      orderBy: { updatedAt: 'desc' },
    });
    if (!found) {
      throw error;
    }
    return found;
  }
}
