import { getStockLevels } from '@/lib/domains/inventory/stock';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import type { InventoryLocation } from '@prisma/client';
import { addCalendarDays, torontoToday, torontoYmd } from '@/lib/domains/stats/storeTime';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { countStoreIdForRequest } from '@/lib/domains/stores/countStoreScope';
import {
  getCycleCountTopNForStore,
  getStoreSettingsForStore,
  touchCycleCountSettingsForStore,
} from '@/lib/domains/stores/storeSettingsForStore';
import {
  fiscalCountRequestDue,
  formatFiscalCountDueLabel,
  mergeDueLabels,
} from '@/lib/domains/inventory/countSessions/fiscalCountDue';
import { listDueFiscalCountRequests } from '@/lib/domains/inventory/countSessions/countRequests';

export const WEEKLY_CYCLE_COUNT_CALENDAR_DAYS = 7;
export const MONTHLY_FULL_COUNT_CALENDAR_DAYS = 30;

export type CycleCountDue = {
  due: boolean;
  label: string;
  weeklyDue: boolean;
  monthlyDue: boolean;
  fiscalDue: boolean;
  fiscalLabels: string[];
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
  scopeDepartment: string | null;
}): boolean {
  return input.scopeLocation == null && input.scopeDepartment == null;
}

export async function loadCycleCountDue(now = new Date()): Promise<CycleCountDue> {
  const scope = await getOperationalStoreForRequest();
  const setting = await getStoreSettingsForStore(scope.storeId, scope);
  const today = torontoToday(now);
  const weeklyDue =
    setting?.weeklyCycleCountEnabled !== false &&
    isCycleCountDue(setting?.lastWeeklyCycleCountAt, WEEKLY_CYCLE_COUNT_CALENDAR_DAYS, today);
  const monthlyDue =
    setting?.monthlyFullCountEnabled !== false &&
    isCycleCountDue(setting?.lastMonthlyFullCountAt, MONTHLY_FULL_COUNT_CALENDAR_DAYS, today);

  const storeId = await countStoreIdForRequest();
  const fiscalRows = await listDueFiscalCountRequests(storeId, today);
  const fiscalLabels = fiscalRows
    .filter((row) => fiscalCountRequestDue(row.dueDateYmd, today, row.status))
    .map((row) => formatFiscalCountDueLabel(row.scope, row.departments));
  const fiscalDue = fiscalLabels.length > 0;

  if (!weeklyDue && !monthlyDue && !fiscalDue) {
    return {
      due: false,
      label: '',
      weeklyDue: false,
      monthlyDue: false,
      fiscalDue: false,
      fiscalLabels: [],
    };
  }
  const parts: string[] = [];
  if (weeklyDue) parts.push('weekly cycle count');
  if (monthlyDue) parts.push('monthly full count');
  if (fiscalDue) parts.push(...fiscalLabels);
  return {
    due: true,
    label: mergeDueLabels(parts),
    weeklyDue,
    monthlyDue,
    fiscalDue,
    fiscalLabels,
  };
}

export async function touchCycleCountTimestampsOnApprove(
  tx: LotTx,
  input: {
    approvedAt: Date;
    scopeLocation: InventoryLocation | null;
    scopeDepartment: string | null;
  },
  sessionStoreId?: string
): Promise<void> {
  const data: { lastWeeklyCycleCountAt: Date; lastMonthlyFullCountAt?: Date } = {
    lastWeeklyCycleCountAt: input.approvedAt,
  };
  if (isFullCountSession(input)) {
    data.lastMonthlyFullCountAt = input.approvedAt;
  }
  if (sessionStoreId) {
    await touchCycleCountSettingsForStore(tx, sessionStoreId, data);
    return;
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
  const storeId = await countStoreIdForRequest();
  const topN = await getCycleCountTopNForStore(storeId);
  const scope = await getOperationalStoreForRequest();
  const levels = scope.multiStore
    ? await getOperationalStockLevels(scope)
    : await getStockLevels();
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