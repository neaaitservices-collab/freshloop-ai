import { cache } from 'react';
import { getBuyListLevelsWithForecast } from '@/lib/domains/inventory/buyListLevels';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import { loadProductionBootstrapData } from '@/lib/domains/manufacturing/productionBootstrap';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { loadReceivePageBootstrap } from '@/lib/domains/receiving/receivePageBootstrap';
import { getAdminStoreStatsBundle } from '@/lib/domains/stats/storeStats';
import { getStatsStoreScopeForRequest } from '@/lib/domains/stores/statsStoreScope';
import { getPlatformSettings } from '@/lib/domains/stats/platformSettings';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';

/** Request-scoped dedupe for RSC (pairs with in-process TTL caches in domain layers). */
export const getStockLevelsRsc = cache(async () => {
  const scope = await getOperationalStoreForRequest();
  if (scope.multiStore) return getOperationalStockLevels(scope);
  return getStockLevels();
});

export const getBuyListLevelsRsc = cache(() => getBuyListLevelsWithForecast());

export const loadProductionBootstrapRsc = cache(async () => {
  const scope = await getOperationalStoreForRequest();
  return loadProductionBootstrapData({}, scope.multiStore ? scope : undefined);
});

export const getPlatformSettingsRsc = cache(() => getPlatformSettings());

export const loadReceivePageBootstrapRsc = cache((staffId: string) =>
  loadReceivePageBootstrap(staffId)
);

export const getAdminStoreStatsBundleRsc = cache(async (rangeKey: string) => {
  const storeScope = await getStatsStoreScopeForRequest();
  if (rangeKey === 'default') return getAdminStoreStatsBundle(null, undefined, storeScope);
  const [from, to, startIso, endIso] = rangeKey.split('|');
  if (!from || !to || !startIso || !endIso) return getAdminStoreStatsBundle(null, undefined, storeScope);
  const startUtc = new Date(startIso);
  const endUtc = new Date(endIso);
  if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime())) {
    return getAdminStoreStatsBundle(null, undefined, storeScope);
  }
  return getAdminStoreStatsBundle({ from, to, startUtc, endUtc }, undefined, storeScope);
});

export function adminStatsRangeCacheKey(transferRange: StoreInstantRange | null): string {
  if (!transferRange) return 'default';
  return `${transferRange.from}|${transferRange.to}|${transferRange.startUtc.toISOString()}|${transferRange.endUtc.toISOString()}`;
}
