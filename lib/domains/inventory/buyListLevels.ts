import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { getStockLevelsWithPosSales, type StockLevel } from '@/lib/domains/inventory/stock';
import { storeCacheKeyPart } from '@/lib/domains/stores/operationalAdminStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getOperationalStockLevelsWithPosSales } from '@/lib/domains/stores/operationalStockLevels';
import {
  applyBuyForecastBatch,
  resolveBuyForecastConfig,
  type BuyForecastConfigInput,
} from '@/lib/domains/inventory/forecasting';

const BUY_LIST_CACHE_MS = 60_000;
const buyListCache = new Map<
  string,
  { at: number; gen: number; value: Promise<StockLevel[]> }
>();

async function loadBuyListLevelsWithForecast(
  partialConfig?: BuyForecastConfigInput,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  const config = resolveBuyForecastConfig(partialConfig);
  const scope = await getOperationalStoreForRequest();
  const levels = (
    scope.multiStore
      ? await getOperationalStockLevelsWithPosSales(scope, config.velocityLookbackDays, options)
      : await getStockLevelsWithPosSales(config.velocityLookbackDays, options)
  ).filter(
    (row) => !row.isManufactured
  );
  const forecasted = applyBuyForecastBatch(levels, config);
  return forecasted.sort(
    (a, b) =>
      Number(b.low) - Number(a.low) ||
      Number(b.forecastDriven) - Number(a.forecastDriven) ||
      a.supplier.localeCompare(b.supplier) ||
      a.name.localeCompare(b.name)
  );
}

async function buyListCacheKey(partialConfig?: BuyForecastConfigInput): Promise<string> {
  const config = resolveBuyForecastConfig(partialConfig);
  const scope = await getOperationalStoreForRequest();
  const seasonal = config.hooks.seasonalFactor ?? 1;
  return `buy-${config.velocityLookbackDays}-${config.leadTimeDays}-${config.safetyStockDays}-${seasonal}${storeCacheKeyPart(scope)}`;
}

/** POS-enriched levels + in-memory forecast (cached per config fingerprint). */
export function getBuyListLevelsWithForecast(
  partialConfig?: BuyForecastConfigInput,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  if (partialConfig) {
    return loadBuyListLevelsWithForecast(partialConfig, options);
  }
  return buyListCacheKey(partialConfig).then((cacheKey) =>
    rememberLedgerRead(
      buyListCache,
      cacheKey,
      BUY_LIST_CACHE_MS,
      () => loadBuyListLevelsWithForecast(partialConfig, options),
      options
    )
  );
}
