import { Department, InventoryLocation, type Prisma } from '@prisma/client';
import { prisma, excludeVolumetricScrapFromStock } from '@/lib/domains/inventory/ledger';
import { rememberLedgerRead } from '@/lib/domains/inventory/ledgerCache';
import { getStockLevels, type StockLevel } from '@/lib/domains/inventory/stock';
import { storeCacheKeyPart } from '@/lib/domains/stores/operationalAdminStoreScope';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import {
  DEPARTMENT_PREP_LOCATIONS,
  departmentPrepAvailability,
} from '@/lib/domains/manufacturing/departmentStockLocation';
import { isDatabaseUnreachableError } from '@/lib/domains/manufacturing/fallbackRecipes';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';
import { normalizeYieldPct, resolveEffectiveYieldPct } from '@/lib/domains/manufacturing/yieldMath';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';

type IngredientSnapshot = { prepStock: number; unitCost: number };

export type RecipeWithBom = Prisma.RecipeGetPayload<{
  include: {
    outputProduct: true;
    bomLines: { include: { ingredientProduct: true } };
  };
}>;

export type BuildManufacturingCatalogOptions = {
  ingredientSnapshots?: Map<string, IngredientSnapshot>;
  /** Active BOM rows — skips a second Prisma recipe round-trip when provided. */
  recipeSource?: RecipeWithBom[];
  bypassCache?: boolean;
};

export function ingredientSnapshotsFromLevels(
  levels: StockLevel[]
): Map<string, IngredientSnapshot> {
  const map = new Map<string, IngredientSnapshot>();
  for (const row of levels) {
    map.set(row.productId, {
      prepStock: row.kitchenPrepQty,
      unitCost: row.unitCost > 0 ? row.unitCost : 0,
    });
  }
  return map;
}

async function loadIngredientSnapshots(options?: {
  bypassCache?: boolean;
  scope?: OperationalStoreScope;
}): Promise<Map<string, IngredientSnapshot>> {
  const scope = options?.scope ?? (await getOperationalStoreForRequest());
  const levels = scope.multiStore
    ? await getOperationalStockLevels(scope, { bypassCache: options?.bypassCache })
    : await getStockLevels({ bypassCache: options?.bypassCache });
  return ingredientSnapshotsFromLevels(levels);
}

function lineFromSnapshot(
  snapshots: Map<string, IngredientSnapshot>,
  ingredientProductId: string,
  name: string,
  standardQtyPerBatch: number,
  unit: string,
  fallbackMac: number,
  allowVariance: boolean,
  department: Department | null | undefined,
  prepQty: Partial<Record<InventoryLocation, number>> | undefined,
  costSources?: {
    movingAverageCost?: number | null;
    standardCost?: number | null;
  },
  yieldFields?: {
    catalogYieldPct?: number | null;
    yieldPctOverride?: number | null;
  }
) {
  const snap = snapshots.get(ingredientProductId);
  const mac = snap && snap.unitCost > 0 ? snap.unitCost : fallbackMac;
  const stock = snap?.prepStock ?? 0;
  const movingAverageCost =
    costSources && 'movingAverageCost' in costSources
      ? costSources.movingAverageCost ?? null
      : snap && snap.unitCost > 0
        ? Number(snap.unitCost.toFixed(4))
        : null;
  const catalogStandardCost =
    costSources && 'standardCost' in costSources ? costSources.standardCost ?? null : null;
  const prep = departmentPrepAvailability(department, prepQty ?? {});
  return {
    ingredientProductId,
    name,
    standardQtyPerBatch,
    unit,
    movingAvgUnitCost: Number(mac.toFixed(4)),
    movingAverageCost,
    catalogStandardCost,
    allowVariance,
    availableKitchenStock: Number(stock.toFixed(2)),
    prepLocationName: prep.locationName,
    prepOnHand: prep.onHand,
    catalogYieldPct: normalizeYieldPct(yieldFields?.catalogYieldPct),
    yieldPctOverride: yieldFields?.yieldPctOverride ?? null,
    effectiveYieldPct: resolveEffectiveYieldPct({
      catalogYieldPct: yieldFields?.catalogYieldPct,
      lineYieldPctOverride: yieldFields?.yieldPctOverride,
    }),
  };
}

type PrepQtyByProduct = Map<string, Partial<Record<InventoryLocation, number>>>;

async function loadPrepContext(
  productIds: string[],
  scope?: OperationalStoreScope
): Promise<{
  departments: Map<string, Department>;
  prepQty: PrepQtyByProduct;
}> {
  if (productIds.length === 0) {
    return { departments: new Map(), prepQty: new Map() };
  }
  const locations = [...DEPARTMENT_PREP_LOCATIONS];
  const storeFilter = operationalStoreWhere(scope?.multiStore ? scope : undefined);
  const [products, inflows, outflows] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, department: true },
    }),
    prisma.inventoryTransaction.groupBy({
      by: ['productId', 'toLocation'],
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          ...(storeFilter ? [storeFilter] : []),
          {
            productId: { in: productIds },
            qtyChange: { gt: 0 },
            toLocation: { in: locations },
          },
        ],
      },
      _sum: { qtyChange: true },
    }),
    prisma.inventoryTransaction.groupBy({
      by: ['productId', 'fromLocation'],
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          ...(storeFilter ? [storeFilter] : []),
          {
            productId: { in: productIds },
            qtyChange: { lt: 0 },
            fromLocation: { in: locations },
          },
        ],
      },
      _sum: { qtyChange: true },
    }),
  ]);
  const departments = new Map(products.map((row) => [row.id, row.department]));
  const prepQty: PrepQtyByProduct = new Map();
  const add = (productId: string, location: InventoryLocation, delta: number) => {
    const current = prepQty.get(productId) ?? {};
    current[location] = Number(((current[location] ?? 0) + delta).toFixed(4));
    prepQty.set(productId, current);
  };
  for (const row of inflows) {
    add(row.productId, row.toLocation, row._sum.qtyChange ?? 0);
  }
  for (const row of outflows) {
    add(row.productId, row.fromLocation, row._sum.qtyChange ?? 0);
  }
  return { departments, prepQty };
}

function mapDbRecipesToKitchenDefinitions(
  dbRecipes: RecipeWithBom[],
  snapshots: Map<string, IngredientSnapshot>,
  defaultLaborRate: number,
  byPrimaryId: Map<string, KitchenRecipeDefinition>,
  departments: Map<string, Department>,
  prepQty: PrepQtyByProduct
): void {
  for (const dbRecipe of dbRecipes) {
      if (dbRecipe.bomLines.length === 0) continue;

      const bom = dbRecipe.bomLines.map((bi) =>
        lineFromSnapshot(
          snapshots,
          bi.ingredientProductId,
          bi.ingredientProduct.name,
          Number(bi.quantityRequired ?? 0),
          bi.unit ?? bi.ingredientProduct.unitType,
          bi.ingredientProduct.standardCost ?? 2,
          true,
          departments.get(bi.ingredientProductId),
          prepQty.get(bi.ingredientProductId),
          {
            standardCost:
              bi.ingredientProduct.standardCost == null
                ? null
                : Number(bi.ingredientProduct.standardCost),
          },
          {
            catalogYieldPct: bi.ingredientProduct.yieldPct,
            yieldPctOverride: bi.yieldPctOverride,
          }
        )
      );
      const recipeLaborRate =
        dbRecipe.laborRate != null && Number(dbRecipe.laborRate) > 0
          ? Number(dbRecipe.laborRate)
          : null;

      byPrimaryId.set(dbRecipe.id, {
        recipeId: dbRecipe.id,
        recipeName: dbRecipe.name,
        category: dbRecipe.category ?? 'Production BOM',
        outputProductId: dbRecipe.outputProductId,
        outputProductName: dbRecipe.outputProduct.name,
        outputDepartment: dbRecipe.outputProduct.department,
        standardBatchYield: Number(dbRecipe.yieldPortions ?? 1),
        outputUnit: dbRecipe.outputProduct.unitType,
        targetRetailPrice: Number(dbRecipe.targetRetailPrice ?? 0),
        prepTimeMinutes: 25,
        laborHours: Number(dbRecipe.laborHours ?? 0),
        laborRatePerHour: Number(dbRecipe.laborRate ?? defaultLaborRate),
        recipeLaborRate,
        packagingCostPerUnit: Number(dbRecipe.packagingCostPerUnit ?? 0),
        bom,
        fallback: false,
        readOnly: false,
      });
  }
}

/**
 * Saved BOM rows only. An empty catalog stays empty.
 * Connection failures and other read errors throw — they do not fill in demo recipes.
 */
export function selectManufacturingCatalog(input: {
  error: unknown | null;
  saved: KitchenRecipeDefinition[];
}): KitchenRecipeDefinition[] {
  if (input.error != null) throw input.error;
  return input.saved;
}

async function buildManufacturingRecipeCatalogUncached(
  options?: BuildManufacturingCatalogOptions
): Promise<KitchenRecipeDefinition[]> {
  const scope = await getOperationalStoreForRequest();
  const snapshots =
    options?.ingredientSnapshots ??
    (await loadIngredientSnapshots({ bypassCache: options?.bypassCache, scope }));
  const storeSetting = await findLatestStoreSetting().catch((error: unknown) => {
    if (isDatabaseUnreachableError(error)) throw error;
    return null;
  });
  const defaultLaborRate = storeSetting?.defaultLaborRatePerHour ?? 17.6;

  const byPrimaryId = new Map<string, KitchenRecipeDefinition>();

  const fillCatalog = async (dbRecipes: RecipeWithBom[]) => {
    const ingredientIds = [
      ...new Set(dbRecipes.flatMap((recipe) => recipe.bomLines.map((line) => line.ingredientProductId))),
    ];
    const { departments, prepQty } = await loadPrepContext(ingredientIds, scope);
    mapDbRecipesToKitchenDefinitions(
      dbRecipes,
      snapshots,
      defaultLaborRate,
      byPrimaryId,
      departments,
      prepQty
    );
  };

  if (options?.recipeSource) {
    await fillCatalog(options.recipeSource);
  } else {
    try {
      const dbRecipes = await prisma.recipe.findMany({
        where: { status: { not: 'COMPLETED' } },
        include: {
          outputProduct: true,
          bomLines: { include: { ingredientProduct: true } },
        },
        orderBy: { name: 'asc' },
      });
      await fillCatalog(dbRecipes);
    } catch (error) {
      return selectManufacturingCatalog({ error, saved: [] });
    }
  }

  return selectManufacturingCatalog({
    error: null,
    saved: Array.from(byPrimaryId.values()),
  });
}

const catalogCache = new Map<
  string,
  { at: number; gen: number; value: Promise<KitchenRecipeDefinition[]> }
>();

const CATALOG_CACHE_MS = 60_000;

export function buildManufacturingRecipeCatalog(
  options?: BuildManufacturingCatalogOptions
): Promise<KitchenRecipeDefinition[]> {
  if (options?.ingredientSnapshots || options?.recipeSource) {
    return buildManufacturingRecipeCatalogUncached(options);
  }
  return getOperationalStoreForRequest().then((scope) =>
    rememberLedgerRead(
      catalogCache,
      `manufacturing-recipes${storeCacheKeyPart(scope)}`,
      CATALOG_CACHE_MS,
      () => buildManufacturingRecipeCatalogUncached(options),
      { bypassCache: options?.bypassCache }
    )
  );
}
