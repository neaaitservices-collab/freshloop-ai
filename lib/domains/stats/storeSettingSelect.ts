import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsScopeCacheKey } from '@/lib/domains/stores/statsStoreScope';

/** Fields present before optional multi-store migration (excludes store_id). */
export const storeSettingSafeSelect = {
  id: true,
  storeName: true,
  targetWastePct: true,
  scrapBucketVolumeL: true,
  estimatedWeightPerLiterKg: true,
  defaultScrapCostPerKg: true,
  defaultLaborRatePerHour: true,
  pullSensitivityDays: true,
  costGuardrailVariancePct: true,
  // priceChangeThresholdPct is omitted so stats and settings reads work before that column exists.
  defaultParCases: true,
  updatedAt: true,
} satisfies Prisma.StoreSettingSelect;

export type StoreSettingSafe = Prisma.StoreSettingGetPayload<{
  select: typeof storeSettingSafeSelect;
}>;

const SETTING_CACHE_MS = 30_000;
const cachedSettingByScope = new Map<
  string,
  { at: number; value: Promise<StoreSettingSafe | null> }
>();

export function invalidateStoreSettingCache(): void {
  cachedSettingByScope.clear();
}

async function findLatestStoreSettingForDefaultScope(): Promise<StoreSettingSafe | null> {
  const storeCount = await prisma.store.count();
  if (storeCount < 2) {
    return prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: storeSettingSafeSelect,
    });
  }
  const defaultStore = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!defaultStore) {
    return prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: storeSettingSafeSelect,
    });
  }
  return prisma.storeSetting.findFirst({
    where: {
      OR: [{ storeId: defaultStore.id }, { storeId: { equals: null } }],
    },
    orderBy: { updatedAt: 'desc' },
    select: storeSettingSafeSelect,
  });
}

async function findLatestStoreSettingQuery(storeScope?: StatsStoreScope): Promise<StoreSettingSafe | null> {
  if (storeScope?.kind === 'store' && !storeScope.isDefaultStore) {
    return prisma.storeSetting.findFirst({
      where: { storeId: storeScope.storeId },
      orderBy: { updatedAt: 'desc' },
      select: storeSettingSafeSelect,
    });
  }
  if (storeScope?.kind === 'store' && storeScope.isDefaultStore) {
    return prisma.storeSetting.findFirst({
      where: {
        OR: [{ storeId: storeScope.storeId }, { storeId: { equals: null } }],
      },
      orderBy: { updatedAt: 'desc' },
      select: storeSettingSafeSelect,
    });
  }
  return findLatestStoreSettingForDefaultScope();
}

export function findLatestStoreSetting(storeScope?: StatsStoreScope): Promise<StoreSettingSafe | null> {
  const cacheKey = statsScopeCacheKey(storeScope);
  const now = Date.now();
  const cached = cachedSettingByScope.get(cacheKey);
  if (cached && now - cached.at < SETTING_CACHE_MS) {
    return cached.value;
  }
  const value = findLatestStoreSettingQuery(storeScope).catch((error: unknown) => {
    cachedSettingByScope.delete(cacheKey);
    throw error;
  });
  cachedSettingByScope.set(cacheKey, { at: now, value });
  return value;
}