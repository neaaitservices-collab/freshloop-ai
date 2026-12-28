import { InventoryLocation } from '@prisma/client';
import { getCachedRealTimeWastePct, prisma, type WasteKpiReport } from '@/lib/domains/inventory/ledger';
import {
  RECIPE_API_LIST_SELECT,
  type RecipeApiListRow,
} from '@/lib/domains/manufacturing/recipeListSelect';
import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { loadProductionInStockLevels, type StockLevel } from '@/lib/domains/inventory/stock';
import { filterLevelsWithAnyStock } from '@/lib/domains/inventory/subInventoryView';
import {
  buildManufacturingRecipeCatalog,
  ingredientSnapshotsFromLevels,
  type RecipeWithBom,
} from '@/lib/domains/manufacturing/buildCatalog';
import {
  mapDbRecipeToFusionResult,
  type DbRecipeForCard,
} from '@/lib/domains/manufacturing/mapDbRecipeToFusion';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';
import { getPlatformSettings, type PlatformSettings } from '@/lib/domains/stats/platformSettings';
import type { RecipeFusionResult } from '@/lib/types';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { listPendingProductionTransfersForCurrentStore } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import {
  mergeInventoryTransactionWhere,
  statsScopeCacheKey,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';

export interface ProductionBootstrapData {
  recipes: RecipeFusionResult[];
  savedRecipeCount: number;
  manufacturingRecipes: KitchenRecipeDefinition[];
  wasteKpi: WasteKpiReport;
  storeSettings: PlatformSettings;
  levelsSummary: StockLevel[];
  pendingDepartmentTransfers: PendingProductionTransferRow[];
}

async function loadBootstrapRecipes(): Promise<RecipeApiListRow[]> {
  return prisma.recipe.findMany({
    select: RECIPE_API_LIST_SELECT,
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * In-stock levels omit catalog SKUs at zero. BOM lines still need that SKU's
 * standard cost and kitchen balance, which the full stock query used to carry.
 */
async function snapshotsForActiveRecipes(
  levels: StockLevel[],
  recipes: RecipeApiListRow[],
  scope?: OperationalStoreScope
) {
  const snapshots = ingredientSnapshotsFromLevels(levels);
  const missing = new Set<string>();
  for (const recipe of recipes) {
    for (const line of recipe.bomLines) {
      if (!snapshots.has(line.ingredientProductId)) missing.add(line.ingredientProductId);
    }
  }
  if (missing.size === 0) return snapshots;

  const ids = [...missing];
  const [products, prepSums] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: ids }, catalogActive: true },
      select: { id: true, standardCost: true },
    }),
    prisma.inventoryTransaction.groupBy({
      by: ['productId'],
      where: mergeInventoryTransactionWhere(
        {
          productId: { in: ids },
          OR: [
            { toLocation: InventoryLocation.Kitchen_Prep, qtyChange: { gt: 0 } },
            { fromLocation: InventoryLocation.Kitchen_Prep, qtyChange: { lt: 0 } },
          ],
        },
        scope?.multiStore
          ? { kind: 'store', storeId: scope.storeId, isDefaultStore: scope.isDefaultStore }
          : undefined
      ),
      _sum: { qtyChange: true },
    }),
  ]);
  const prepById = new Map(prepSums.map((row) => [row.productId, row._sum.qtyChange ?? 0]));
  for (const product of products) {
    const cost = product.standardCost;
    snapshots.set(product.id, {
      prepStock: Number((prepById.get(product.id) ?? 0).toFixed(2)),
      unitCost: cost != null && cost > 0 ? cost : 0,
    });
  }
  return snapshots;
}

const BOOTSTRAP_CACHE_MS = 45_000;
const bootstrapCache = new Map<
  string,
  { at: number; gen: number; value: Promise<ProductionBootstrapData> }
>();

function operationalWasteScope(scope?: OperationalStoreScope): StatsStoreScope | undefined {
  if (!scope?.multiStore) return undefined;
  return { kind: 'store', storeId: scope.storeId, isDefaultStore: scope.isDefaultStore };
}

async function loadProductionBootstrapDataUncached(
  options?: LedgerReadOptions,
  operationalScope?: OperationalStoreScope
): Promise<ProductionBootstrapData> {
  const storeSettingsPromise = getPlatformSettings(options);
  const wasteScope = operationalWasteScope(operationalScope);

  const levelsPromise =
    operationalScope?.multiStore
      ? getOperationalStockLevels(operationalScope, options).then((levels) =>
          filterLevelsWithAnyStock(levels)
        )
      : loadProductionInStockLevels();

  const [storeSettings, dbRecipes, wasteKpi, rawLevels, pendingDepartmentTransfers] =
    await Promise.all([
    storeSettingsPromise,
    loadBootstrapRecipes(),
    getCachedRealTimeWastePct(options, wasteScope),
    levelsPromise,
    listPendingProductionTransfersForCurrentStore(),
  ]);

  const activeBomRecipes = dbRecipes.filter((r) => r.status !== 'COMPLETED');
  const snapshots = await snapshotsForActiveRecipes(
    rawLevels,
    activeBomRecipes,
    operationalScope
  );
  const manufacturingRecipes = await buildManufacturingRecipeCatalog({
    ingredientSnapshots: snapshots,
    recipeSource: activeBomRecipes as RecipeWithBom[],
  });

  const recipes = dbRecipes.map((r) => mapDbRecipeToFusionResult(r as DbRecipeForCard));
  const levelsSummary = filterLevelsWithAnyStock(rawLevels);

  return {
    recipes,
    savedRecipeCount: recipes.length,
    manufacturingRecipes,
    wasteKpi,
    storeSettings,
    levelsSummary,
    pendingDepartmentTransfers,
  };
}

/** Single initial payload for `/production` (recipes, BOM catalog, waste KPI, settings, stock levels). */
export function loadProductionBootstrapData(
  options?: LedgerReadOptions,
  operationalScope?: OperationalStoreScope
): Promise<ProductionBootstrapData> {
  const cacheKey =
    operationalScope?.multiStore
      ? `production-bootstrap|${statsScopeCacheKey(operationalWasteScope(operationalScope))}`
      : 'production-bootstrap';
  return rememberLedgerRead(
    bootstrapCache,
    cacheKey,
    BOOTSTRAP_CACHE_MS,
    () => loadProductionBootstrapDataUncached(options, operationalScope),
    options
  );
}
