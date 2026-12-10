import { prisma } from '@/lib/db/prisma';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import type { Department, InventoryLocation } from '@prisma/client';
import { addCalendarDays, torontoToday, torontoYmd } from '@/lib/domains/stats/storeTime';
import type { LotTx } from '@/lib/domains/inventory/lots';

export const WEEKLY_CYCLE_COUNT_CALENDAR_DAYS = 7;
export const MONTHLY_FULL_COUNT_CALENDAR_DAYS = 30;

export type CycleCountDue = {
  due: boolean;
  label: string;
  weeklyDue: boolean;
  monthlyDue: boolean;
};

export function isCycleCountDue(
  lastAt: Date | null | undefined,
  intervalCalendarDays: number,
  todayYmd: string
): boolean {
  if (!lastAt) return true;
  const dueYmd = addCalendarDays(torontoYmd(lastAt), intervalCalendarDays);
  return todayYmd >= dueYmd;
}

export function isFullCountSession(input: {
  scopeLocation: InventoryLocation | null;
  scopeDepartment: Department | null;
}): boolean {
  return input.scopeLocation == null && input.scopeDepartment == null;
}

export async function loadCycleCountDue(now = new Date()): Promise<CycleCountDue> {
  const setting = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: {
      weeklyCycleCountEnabled: true,
      monthlyFullCountEnabled: true,
      lastWeeklyCycleCountAt: true,
      lastMonthlyFullCountAt: true,
    },
  });
  const today = torontoToday(now);
  const weeklyDue =
    setting?.weeklyCycleCountEnabled !== false &&
    isCycleCountDue(setting?.lastWeeklyCycleCountAt, WEEKLY_CYCLE_COUNT_CALENDAR_DAYS, today);
  const monthlyDue =
    setting?.monthlyFullCountEnabled !== false &&
    isCycleCountDue(setting?.lastMonthlyFullCountAt, MONTHLY_FULL_COUNT_CALENDAR_DAYS, today);

  if (!weeklyDue && !monthlyDue) {
    return { due: false, label: '', weeklyDue: false, monthlyDue: false };
  }
  const parts: string[] = [];
  if (weeklyDue) parts.push('weekly cycle count');
  if (monthlyDue) parts.push('monthly full count');
  return {
    due: true,
    label: parts.join(' + '),
    weeklyDue,
    monthlyDue,
  };
}

export async function touchCycleCountTimestampsOnApprove(
  tx: LotTx,
  input: {
    approvedAt: Date;
    scopeLocation: InventoryLocation | null;
    scopeDepartment: Department | null;
  }
): Promise<void> {
  const data: { lastWeeklyCycleCountAt: Date; lastMonthlyFullCountAt?: Date } = {
    lastWeeklyCycleCountAt: input.approvedAt,
  };
  if (isFullCountSession(input)) {
    data.lastMonthlyFullCountAt = input.approvedAt;
  }
  const setting = await tx.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (setting) {
    await tx.storeSetting.update({
      where: { id: setting.id },
      data,
    });
    return;
  }
  await tx.storeSetting.create({ data });
}

/** Top-N catalog SKUs by on-hand × unit cost for weekly cycle prompts. */
export async function topCycleCountSkus(limit = 20): Promise<Array<{ productId: string; name: string; value: number }>> {
  const setting = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { cycleCountTopN: true },
  });
  const topN = setting?.cycleCountTopN ?? 20;
  const levels = await getStockLevels();
  return levels
    .map((row) => ({
      productId: row.productId,
      name: row.name,
      value: Number(((row.onHand ?? 0) * (row.receiveCaseCost ?? 0)).toFixed(2)),
    }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, Math.min(limit, topN));
}