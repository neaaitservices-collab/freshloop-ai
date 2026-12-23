import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import {
  invalidateStoreSettingCache,
  storeSettingSafeSelect,
  type StoreSettingSafe,
} from '@/lib/domains/stats/storeSettingSelect';

export const storeSettingFullSelect = {
  ...storeSettingSafeSelect,
  priceChangeThresholdPct: true,
  countVarianceThresholdPct: true,
  countVarianceThresholdCad: true,
  cycleCountTopN: true,
  weeklyCycleCountEnabled: true,
  monthlyFullCountEnabled: true,
  lastWeeklyCycleCountAt: true,
  lastMonthlyFullCountAt: true,
  countReportEmail: true,
  fefoExpiryGraceDays: true,
  freshloopMonthlyCostCents: true,
  storeId: true,
} satisfies Prisma.StoreSettingSelect;

export type StoreSettingFull = Prisma.StoreSettingGetPayload<{
  select: typeof storeSettingFullSelect;
}>;

export function defaultStoreSettingWhere(defaultStoreId: string) {
  return {
    OR: [{ storeId: defaultStoreId }, { storeId: { equals: null } }],
  };
}

async function isMultiStore(): Promise<boolean> {
  const count = await prisma.store.count();
  return count >= 2;
}

export async function findDefaultPinnedStoreSetting(): Promise<StoreSettingSafe | null> {
  if (!(await isMultiStore())) {
    return prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: storeSettingSafeSelect,
    });
  }
  const scope = await getOperationalStoreForRequest();
  return prisma.storeSetting.findFirst({
    where: defaultStoreSettingWhere(scope.defaultStoreId),
    orderBy: { updatedAt: 'desc' },
    select: storeSettingSafeSelect,
  });
}

async function readDefaultFullRow(defaultStoreId: string): Promise<StoreSettingFull | null> {
  return prisma.storeSetting.findFirst({
    where: defaultStoreSettingWhere(defaultStoreId),
    orderBy: { updatedAt: 'desc' },
    select: storeSettingFullSelect,
  });
}

async function readRowForStore(storeId: string): Promise<StoreSettingFull | null> {
  return prisma.storeSetting.findFirst({
    where: { storeId },
    orderBy: { updatedAt: 'desc' },
    select: storeSettingFullSelect,
  });
}

/** Effective settings for a store (falls back to default-store values without writing when no row exists). */
export async function getStoreSettingsForStore(
  storeId: string,
  scope?: OperationalStoreScope
): Promise<StoreSettingFull | null> {
  const resolvedScope = scope ?? (await getOperationalStoreForRequest());
  if (!resolvedScope.multiStore) {
    return prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: storeSettingFullSelect,
    });
  }
  const own = await readRowForStore(storeId);
  if (own) return own;
  return readDefaultFullRow(resolvedScope.defaultStoreId);
}

export async function getOperationalStoreSettings(
  scope?: OperationalStoreScope
): Promise<StoreSettingFull | null> {
  const resolvedScope = scope ?? (await getOperationalStoreForRequest());
  return getStoreSettingsForStore(resolvedScope.storeId, resolvedScope);
}

export async function getCountVarianceThresholdsForStore(storeId: string): Promise<{
  thresholdPct: number;
  thresholdCad: number;
}> {
  const scope = await getOperationalStoreForRequest();
  const row = await getStoreSettingsForStore(storeId, scope);
  return {
    thresholdPct: row?.countVarianceThresholdPct ?? 10,
    thresholdCad: row?.countVarianceThresholdCad ?? 25,
  };
}

export async function getDefaultParCasesForStore(storeId: string): Promise<number> {
  const scope = await getOperationalStoreForRequest();
  const row = await getStoreSettingsForStore(storeId, scope);
  return row?.defaultParCases ?? 2;
}

export async function getCycleCountTopNForStore(storeId: string): Promise<number> {
  const scope = await getOperationalStoreForRequest();
  const row = await getStoreSettingsForStore(storeId, scope);
  return row?.cycleCountTopN ?? 20;
}

type StoreSettingWriteData = Omit<
  Prisma.StoreSettingUncheckedCreateInput,
  'id' | 'updatedAt' | 'storeId'
>;

export async function upsertStoreSettingForStore(
  storeId: string,
  data: StoreSettingWriteData,
  scope?: OperationalStoreScope
): Promise<StoreSettingFull> {
  const resolvedScope = scope ?? (await getOperationalStoreForRequest());
  if (!resolvedScope.multiStore) {
    const existing = await prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (existing) {
      return prisma.storeSetting.update({
        where: { id: existing.id },
        data,
        select: storeSettingFullSelect,
      });
    }
    return prisma.storeSetting.create({
      data,
      select: storeSettingFullSelect,
    });
  }

  const existingForStore = await prisma.storeSetting.findFirst({
    where: { storeId },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (existingForStore) {
    invalidateStoreSettingCache();
    return prisma.storeSetting.update({
      where: { id: existingForStore.id },
      data,
      select: storeSettingFullSelect,
    });
  }
  invalidateStoreSettingCache();
  return prisma.storeSetting.create({
    data: { ...data, storeId },
    select: storeSettingFullSelect,
  });
}

export async function touchCycleCountSettingsForStore(
  tx: Prisma.TransactionClient,
  sessionStoreId: string,
  data: {
    lastWeeklyCycleCountAt: Date;
    lastMonthlyFullCountAt?: Date;
  }
): Promise<void> {
  const multi = (await tx.store.count()) >= 2;
  if (!multi) {
    const setting = await tx.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (setting) {
      await tx.storeSetting.update({ where: { id: setting.id }, data });
      return;
    }
    await tx.storeSetting.create({ data });
    return;
  }

  const row = await tx.storeSetting.findFirst({
    where: { storeId: sessionStoreId },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (row) {
    await tx.storeSetting.update({ where: { id: row.id }, data });
    return;
  }
  await tx.storeSetting.create({ data: { ...data, storeId: sessionStoreId } });
}