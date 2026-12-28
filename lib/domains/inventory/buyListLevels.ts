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
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';
import {
  applyBuyForecastQueryToSettings,
  buyForecastOverridesToSettingsPartial,
  getEffectiveOrderingSettingsForStore,
  mergeBuyListForecastOverrides,
  type BuyListForecastQueryOverrides,
} from '@/lib/domains/orders/orderingSettings';

const BUY_LIST_CACHE_MS = 60_000;
const buyListCache = new Map<
  string,
  { at: number; gen: number; value: Promise<StockLevel[]> }
>();

export type BuyListLevelsLoadOptions = LedgerReadOptions & {
  forecastOverrides?: BuyListForecastQueryOverrides;
};

function forecastOverridesCachePart(overrides?: BuyListForecastQueryOverrides): string {
  if (!overrides) return '';
  return [
    overrides.velocityLookbackDays ?? 'x',
    overrides.leadTimeDays ?? 'x',
    overrides.safetyStockDays ?? 'x',
    overrides.seasonalFactor ?? 'x',
  ].join(':');
}

async function resolveOrderingSettingsForBuyList(
  forecastOverrides?: BuyListForecastQueryOverrides
) {
  const scope = await getOperationalStoreForRequest();
  const baseSettings = await getEffectiveOrderingSettingsForStore(scope.storeId);
  const settings = applyBuyForecastQueryToSettings(
    baseSettings,
    buyForecastOverridesToSettingsPartial(forecastOverrides)
  );
  return { scope, settings };
}

async function enrichWithOrderSuggestions(
  levels: StockLevel[],
  forecastOverrides?: BuyListForecastQueryOverrides,
  extraProductionByProduct?: Map<string, number>
): Promise<StockLevel[]> {
  const { scope, settings } = await resolveOrderingSettingsForBuyList(forecastOverrides);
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
      extraProductionDemandUnits: extraProductionByProduct?.get(row.productId) ?? 0,
    };
    return applyOrderSuggestionToLevel(row, settings, merged);
  });
}

async function loadBuyListLevelsWithForecast(
  partialConfig?: BuyForecastConfigInput,
  options?: BuyListLevelsLoadOptions
): Promise<StockLevel[]> {
  const forecastOverrides = mergeBuyListForecastOverrides(
    partialConfig,
    options?.forecastOverrides
  );
  const { scope, settings } = await resolveOrderingSettingsForBuyList(forecastOverrides);
  const ledgerOptions: LedgerReadOptions | undefined = options;
  const allLevels =
    scope.multiStore
      ? await getOperationalStockLevelsWithPosSales(scope, settings.lookbackDays, ledgerOptions)
      : await getStockLevelsWithPosSales(settings.lookbackDays, ledgerOptions);
  const internalForecast = await computeInternalProductionForecast(
    allLevels,
    settings,
    scope.multiStore ? scope : undefined
  );
  const levels = allLevels.filter((row) => !row.isManufactured);

  const batchConfig = resolveBuyForecastConfig({
    velocityLookbackDays: settings.lookbackDays,
    leadTimeDays: settings.deliveryDays,
    safetyStockDays: settings.safetyDays,
    hooks: {
      seasonalFactor: settings.seasonalFactor && settings.seasonalFactor > 0 ? settings.seasonalFactor : 1,
    },
  });

  let forecasted: StockLevel[];
  try {
    forecasted = await enrichWithOrderSuggestions(
      levels,
      forecastOverrides,
      internalForecast.extraProductionDemandByIngredient
    );
  } catch {
    forecasted = applyBuyForecastBatch(levels, batchConfig);
  }

  return forecasted.sort(
    (a, b) =>
      Number(b.low) - Number(a.low) ||
      Number(b.forecastDriven) - Number(a.forecastDriven) ||
      a.supplier.localeCompare(b.supplier) ||
      a.name.localeCompare(b.name)
  );
}

async function buyListCacheKey(forecastOverrides?: BuyListForecastQueryOverrides): Promise<string> {
  const { scope, settings } = await resolveOrderingSettingsForBuyList(forecastOverrides);
  const seasonal = settings.seasonalFactor && settings.seasonalFactor > 0 ? settings.seasonalFactor : 1;
  const settingsKey = [
    settings.lookbackDays,
    settings.slowLookbackDays,
    settings.slowThreshold,
    settings.deliveryDays,
    settings.nextOrderDays,
    settings.safetyDays,
    settings.capPerishables ? 1 : 0,
  ].join('-');
  const overridePart = forecastOverridesCachePart(forecastOverrides);
  return `buy-os-${settingsKey}-${seasonal}-${overridePart}${storeCacheKeyPart(scope)}`;
}

/** POS-enriched levels + in-memory forecast (cached per config fingerprint). */
export function getBuyListLevelsWithForecast(
  partialConfig?: BuyForecastConfigInput,
  options?: BuyListLevelsLoadOptions
): Promise<StockLevel[]> {
  const forecastOverrides = mergeBuyListForecastOverrides(
    partialConfig,
    options?.forecastOverrides
  );
  if (forecastOverrides) {
    return loadBuyListLevelsWithForecast(partialConfig, options);
  }
  if (partialConfig) {
    return loadBuyListLevelsWithForecast(partialConfig, options);
  }
  return buyListCacheKey(undefined).then((cacheKey) =>
    rememberLedgerRead(
      buyListCache,
      cacheKey,
      BUY_LIST_CACHE_MS,
      () => loadBuyListLevelsWithForecast(undefined, options),
      options
    )
  );
}