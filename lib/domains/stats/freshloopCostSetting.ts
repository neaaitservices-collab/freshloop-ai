import { prisma } from '@/lib/db/prisma';
import { findLatestStoreSetting, invalidateStoreSettingCache } from '@/lib/domains/stats/storeSettingSelect';
import {
  DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS,
  freshLoopMonthlyCostUsd,
  isDefaultFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMonthlyCost';
import { fromCents, toCents } from '@/lib/utils/money';

export async function readFreshloopMonthlyCostCents(): Promise<number | null> {
  try {
    const row = await findLatestStoreSettingWithFreshloopCost();
    return row?.freshloopMonthlyCostCents ?? null;
  } catch {
    return null;
  }
}

export async function readFreshloopMonthlyCostUsd(): Promise<number> {
  const cents = await readFreshloopMonthlyCostCents();
  return freshLoopMonthlyCostUsd(cents);
}

export async function saveFreshloopMonthlyCostUsd(
  monthlyCostUsd: number
): Promise<{ monthlyCostUsd: number; isDefault: boolean }> {
  if (!Number.isFinite(monthlyCostUsd) || monthlyCostUsd < 0) {
    throw new Error('FreshLoop monthly cost must be a non-negative number.');
  }
  const cents = toCents(monthlyCostUsd);
  const existing = await findLatestStoreSetting();
  if (!existing) {
    throw new Error('Store settings must exist before setting FreshLoop cost.');
  }
  try {
    await prisma.storeSetting.update({
      where: { id: existing.id },
      data: { freshloopMonthlyCostCents: cents },
    });
  } catch {
    throw new Error('FreshLoop monthly cost could not be saved. Run the database migration.');
  }
  invalidateStoreSettingCache();
  return { monthlyCostUsd: fromCents(cents), isDefault: isDefaultFreshLoopMonthlyCost(cents) };
}

async function findLatestStoreSettingWithFreshloopCost() {
  const row = await findLatestStoreSetting();
  if (!row) return null;
  return prisma.storeSetting.findUnique({
    where: { id: row.id },
    select: { freshloopMonthlyCostCents: true },
  });
}

export function freshloopCostCentsOrNull(value: number | null | undefined): number | null {
  if (value == null) return null;
  return value === DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS ? null : value;
}