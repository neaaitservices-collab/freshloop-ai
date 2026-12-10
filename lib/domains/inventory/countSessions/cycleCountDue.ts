import { prisma } from '@/lib/db/prisma';
import { getStockLevels } from '@/lib/domains/inventory/stock';

const WEEK_MS = 7 * 86_400_000;
const MONTH_MS = 30 * 86_400_000;

export type CycleCountDue = {
  due: boolean;
  label: string;
  weeklyDue: boolean;
  monthlyDue: boolean;
};

export async function loadCycleCountDue(): Promise<CycleCountDue> {
  const setting = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: {
      weeklyCycleCountEnabled: true,
      monthlyFullCountEnabled: true,
      lastWeeklyCycleCountAt: true,
      lastMonthlyFullCountAt: true,
    },
  });
  const now = Date.now();
  const weeklyDue =
    setting?.weeklyCycleCountEnabled !== false &&
    (!setting?.lastWeeklyCycleCountAt ||
      now - setting.lastWeeklyCycleCountAt.getTime() >= WEEK_MS);
  const monthlyDue =
    setting?.monthlyFullCountEnabled !== false &&
    (!setting?.lastMonthlyFullCountAt ||
      now - setting.lastMonthlyFullCountAt.getTime() >= MONTH_MS);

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