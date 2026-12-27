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
import { loadBuyListInputs } from '@/lib/domains/inventory/buyListInputs';
import { applyOrderSuggestionToLevel } from '@/lib/domains/inventory/orderSuggestion';
import {
  applyBuyForecastQueryToSettings,
  getEffectiveOrderingSettingsForStore,
} from '@/lib/domains/orders/orderingSettings';

const BUY_LIST_CACHE_MS = 60_000;
const buyListCache = new Map<
  string,
  { at: number; gen: number; value: Promise<StockLevel[]> }
>();

async function enrichWithOrderSuggestions(
  levels: StockLevel[],
  partialConfig?: BuyForecastConfigInput
): Promise<StockLevel[]> {
  const scope = await getOperationalStoreForRequest();
  const baseSettings = await getEffectiveOrderingSettingsForStore(scope.storeId);
  const config = partialConfig ? resolveBuyForecastConfig(partialConfig) : null;
  const settings = applyBuyForecastQueryToSettings(baseSettings, config ?? undefined);
  const productIds = levels.map((row) => row.productId);
  const scopeFilter = scope.multiStore ? scope : undefined;
  const inputs = await loadBuyListInputs(
    productIds,
    { lookbackDays: settings.lookbackDays, slowLookbackDays: settings.slowLookbackDays },
    scopeFilter
  );
  return levels.map((row) => {
    const input = inputs.byProduct.get(row.productId) ?? {
      primaryWindowUnits: row.posSoldInWindow ?? 0,
      slowWindowUnits: row.posSoldInWindow ?? 0,
      usesProductionConsume: false,
      expiredStorageQty: 0,
      storageQty: row.storageQty ?? 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
    };
    const ledgerStorage = Number(row.storageQty ?? 0);
    const merged: typeof input = {
      ...input,
      storageQty: ledgerStorage > 0 ? ledgerStorage : input.storageQty,
      expiredStorageQty: Math.min(input.expiredStorageQty, Math.max(ledgerStorage, input.storageQty)),
    };
    return applyOrderSuggestionToLevel(row, settings, merged);
  });
}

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
  ).filter((row) => !row.isManufactured);

  let forecasted: StockLevel[];
  try {
    forecasted = await enrichWithOrderSuggestions(levels, partialConfig);
  } catch {
    forecasted = applyBuyForecastBatch(levels, config);
  }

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
  const settings = await getEffectiveOrderingSettingsForStore(scope.storeId);
  const seasonal = config.hooks.seasonalFactor ?? 1;
  const settingsKey = [
    settings.lookbackDays,
    settings.slowLookbackDays,
    settings.slowThreshold,
    settings.deliveryDays,
    settings.nextOrderDays,
    settings.safetyDays,
    settings.capPerishables ? 1 : 0,
  ].join('-');
  return `buy-os-${settingsKey}-${config.velocityLookbackDays}-${config.leadTimeDays}-${config.safetyStockDays}-${seasonal}${storeCacheKeyPart(scope)}`;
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