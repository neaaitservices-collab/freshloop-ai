import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { getStockLevelsWithPosSales, type StockLevel } from '@/lib/domains/inventory/stock';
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
  const levels = (
    await getStockLevelsWithPosSales(config.velocityLookbackDays, options)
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

function buyListCacheKey(partialConfig?: BuyForecastConfigInput): string {
  const config = resolveBuyForecastConfig(partialConfig);
  const seasonal = config.hooks.seasonalFactor ?? 1;
  return `buy-${config.velocityLookbackDays}-${config.leadTimeDays}-${config.safetyStockDays}-${seasonal}`;
}

/** POS-enriched levels + in-memory forecast (cached per config fingerprint). */
export function getBuyListLevelsWithForecast(
  partialConfig?: BuyForecastConfigInput,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  if (partialConfig) {
    return loadBuyListLevelsWithForecast(partialConfig, options);
  }
  return rememberLedgerRead(
    buyListCache,
    buyListCacheKey(partialConfig),
    BUY_LIST_CACHE_MS,
    () => loadBuyListLevelsWithForecast(partialConfig, options),
    options
  );
}
