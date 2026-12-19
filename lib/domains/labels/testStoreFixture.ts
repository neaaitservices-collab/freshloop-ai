import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

/** Stable slug so label-settings integration tests share one store they never delete. */
export const LABEL_SETTINGS_FIXTURE_STORE_SLUG = 'freshloop-ci-label-settings-fixture';

/** Older than the count-sessions fixture (`new Date(0)`) so callerStoreId resolves here. */
const FIXTURE_CREATED_AT = new Date(-86_400_000);

/**
 * Prisma errors from the createRequire client are not instanceof the ESM
 * PrismaClientKnownRequestError, so a code check is what CI actually sees.
 */
function isUniqueViolation(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2002';
}

export async function ensureLabelSettingsFixtureStore() {
  let row;
  try {
    row = await prisma.store.upsert({
      where: { slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG },
      update: {},
      create: {
        slug: LABEL_SETTINGS_FIXTURE_STORE_SLUG,
        name: 'CI label settings fixture store',
        createdAt: FIXTURE_CREATED_AT,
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
    if (found.createdAt.getTime() !== FIXTURE_CREATED_AT.getTime()) {
      return prisma.store.update({
        where: { id: found.id },
        data: { createdAt: FIXTURE_CREATED_AT },
      });
    }
    return found;
  }

  if (row.createdAt.getTime() !== FIXTURE_CREATED_AT.getTime()) {
    return prisma.store.update({
      where: { id: row.id },
      data: { createdAt: FIXTURE_CREATED_AT },
    });
  }
  return row;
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
