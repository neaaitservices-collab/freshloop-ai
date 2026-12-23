import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { storeProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { getAdminPeriodFigures } from '@/lib/domains/stats/storeStats';
import type { AdminPeriodFigures } from '@/lib/domains/stats/storeStatsTypes';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import { prisma } from '@/lib/db/prisma';

export type AllStoresRollupRow = {
  storeId: string | 'total';
  name: string;
  netSales: number | null;
  cogs: number | null;
  grossProfit: number | null;
  knownWaste: number | null;
  netCountVariance: number | null;
  inventoryOnHand: number | null;
};

function rollupFromPeriod(period: AdminPeriodFigures): Omit<AllStoresRollupRow, 'storeId' | 'name'> {
  const profitability = storeProfitability({
    sales: period.sales,
    departments: period.statsByDepartment ?? null,
    knownWasteCost: period.knownWasteByItem?.total ?? null,
    countLossDollars: period.countLossDollars,
    countGainDollars: period.countGainDollars,
    stockHandled: null,
    rescuedTotal: period.rescuedValue,
  });
  return {
    netSales: period.sales,
    cogs: profitability.cogs ?? null,
    grossProfit: profitability.grossProfit ?? null,
    knownWaste: period.knownWasteByItem?.total ?? null,
    netCountVariance: profitability.countVarianceNet,
    inventoryOnHand: period.inventoryByItem?.total ?? null,
  };
}

export async function loadAllStoresRollup(range: StoreInstantRange): Promise<{
  stores: AllStoresRollupRow[];
  total: AllStoresRollupRow;
}> {
  const stores = await listStores();
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? stores[0]?.id ?? null;

  const storeRows: AllStoresRollupRow[] = [];
  for (const store of stores) {
    const scope: StatsStoreScope = {
      kind: 'store',
      storeId: store.id,
      isDefaultStore: defaultStoreId !== null && store.id === defaultStoreId,
    };
    const period = await getAdminPeriodFigures(range, { bypassCache: true }, scope);
    storeRows.push({
      storeId: store.id,
      name: store.name,
      ...rollupFromPeriod(period),
    });
  }

  const totalPeriod = await getAdminPeriodFigures(range, { bypassCache: true }, { kind: 'all' });
  const total: AllStoresRollupRow = {
    storeId: 'total',
    name: 'Total',
    ...rollupFromPeriod(totalPeriod),
  };

  return { stores: storeRows, total };
}