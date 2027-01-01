import { InventoryLocation, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  getStockLevel,
  getStockLevels,
  getStockLevelsWithPosSales,
  listOpenInventoryLots,
  lookupOnHand,
  matchProduct,
  type StockLevel,
  type OnHandLookup,
  type OpenLotRow,
} from '@/lib/domains/inventory/stock';
import type { LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { parsePosSalesDaysParam, posSalesWindowStart } from '@/lib/domains/inventory/posSalesUnits';
import {
  DEFAULT_PAR_CASES,
  normalizeParCases,
  stockFromPar,
} from '@/lib/domains/inventory/parLevel';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { normalizePullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import type { PullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import { getCatalogProductNames } from '@/lib/domains/inventory/catalogProductIndex';
import { excludeVolumetricScrapFromStock } from '@/lib/domains/inventory/ledger';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  statsStoreJoinOn,
  statsStoreSql,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import {
  applyScopedLotShelfFields,
  loadOperationalLotShelfDates,
} from '@/lib/domains/stores/operationalLotShelfScope';
import { attachFloorDepartmentBreakdowns } from '@/lib/domains/inventory/floorDepartmentBreakdown';

function toStatsStore(scope: OperationalStoreScope): Extract<StatsStoreScope, { kind: 'store' }> {
  return { kind: 'store', storeId: scope.storeId, isDefaultStore: scope.isDefaultStore };
}

type ScopedStockRow = {
  productId: string;
  name: string;
  onHand: number;
  onHandCases: number;
  kitchenPrepQty: number;
  productionQty: number;
  storageQty: number;
  isManufactured: boolean;
  hasStockHistory: boolean;
  posSoldInWindow?: number | null;
  expiredFloorQty: number;
};

async function loadStockDefaults(): Promise<{
  pullDays: PullSensitivityDays;
  defaultParCases: number;
}> {
  const setting = await findLatestStoreSetting();
  return {
    pullDays: normalizePullSensitivityDays(setting?.pullSensitivityDays),
    defaultParCases: normalizeParCases(setting?.defaultParCases ?? DEFAULT_PAR_CASES),
  };
}

async function queryScopedQuantityRows(
  scope: OperationalStoreScope,
  productId?: string,
  posSalesFrom?: Date
): Promise<ScopedStockRow[]> {
  const statsScope = toStatsStore(scope);
  const joinOn = statsStoreJoinOn(statsScope, 't');
  const productFilter = productId
    ? Prisma.sql`AND p.id = ${productId}`
    : Prisma.sql`AND p."catalogActive" = true AND p.merged_into_id IS NULL`;
  const posCol = posSalesFrom
    ? Prisma.sql`COALESCE((
        SELECT SUM(ABS(s."Qty_Change"))::float8
        FROM "Inventory_Transactions" s
        WHERE s."Product_ID" = p.id
          AND s."Transaction_Type" IN ('Sale'::"TransactionType", 'POS_Sale'::"TransactionType")
          AND s."timestamp" >= ${posSalesFrom}
          ${statsStoreSql(statsScope, 's')}
      ), 0)::float8`
    : Prisma.sql`NULL::float8`;

  return prisma.$queryRaw<ScopedStockRow[]>`
    SELECT
      p.id AS "productId",
      p.name,
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "onHand",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Kitchen_Prep'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Kitchen_Prep'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "kitchenPrepQty",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "productionQty",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Main_Storage'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Main_Storage'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "storageQty",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) > 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) < 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
          ELSE 0
        END
      ), 0)::float8 AS "onHandCases",
      p."isManufactured" AS "isManufactured",
      (COUNT(t.id) > 0) AS "hasStockHistory",
      COALESCE((
        SELECT SUM(l.qty_remaining)::float8
        FROM inventory_lots l
        WHERE l.product_id = p.id
          AND l.location = 'Retail_Floor'::"InventoryLocation"
          AND l.qty_remaining > 0
          AND l.expiration_date IS NOT NULL
          AND l.expiration_date < NOW()
          ${statsStoreSql(statsScope, 'l')}
      ), 0)::float8 AS "expiredFloorQty",
      ${posCol} AS "posSoldInWindow"
    FROM products p
    LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id AND ${joinOn}
    WHERE TRUE ${productFilter}
    GROUP BY p.id
  `;
}

function overlayScopedQuantities(
  base: StockLevel,
  scoped: ScopedStockRow,
  posSalesDays?: number
): StockLevel {
  const onHand = Number(scoped.onHand) || 0;
  const expiredFloorQty = Number(scoped.expiredFloorQty) || 0;
  const usableOnHand =
    onHand > 0 ? Math.max(0, Number((onHand - expiredFloorQty).toFixed(2))) : onHand;
  const parRated = base.isManufactured
    ? { low: false, orderCases: 0, orderCost: 0, onHandCases: base.onHandCases, parCases: base.parCases, parUnits: base.parUnits }
    : stockFromPar({
        onHand: usableOnHand,
        casePackSize: base.casePackSize,
        unitCost: base.unitCost,
        parCases: base.parCases,
        minOnHandUnits: base.minOnHandUnits,
      });
  const row: StockLevel = {
    ...base,
    onHand,
    expiredFloorQty,
    usableOnHand,
    onHandCases:
      scoped.onHandCases == null ? parRated.onHandCases : Number(scoped.onHandCases),
    kitchenPrepQty: Number(scoped.kitchenPrepQty) || 0,
    productionQty: Number(scoped.productionQty) || 0,
    storageQty: Number(scoped.storageQty) || 0,
    hasStockHistory: Boolean(scoped.hasStockHistory),
    low: parRated.low,
    orderCases: parRated.orderCases,
    orderCost: parRated.orderCost,
    parUnits: parRated.parUnits,
  };
  if (posSalesDays !== undefined) {
    return {
      ...row,
      posSalesDays,
      posSoldInWindow: Number(scoped.posSoldInWindow ?? 0),
    };
  }
  return row;
}

async function mergeScopedLevels(
  scope: OperationalStoreScope,
  options?: LedgerReadOptions,
  posDays?: number
): Promise<StockLevel[]> {
  const [baseLevels, scopedRows, defaults] = await Promise.all([
    posDays !== undefined
      ? getStockLevelsWithPosSales(posDays, options)
      : getStockLevels(options),
    queryScopedQuantityRows(
      scope,
      undefined,
      posDays !== undefined ? posSalesWindowStart(parsePosSalesDaysParam(String(posDays), 7)) : undefined
    ),
    loadStockDefaults(),
  ]);
  const qtyById = new Map(scopedRows.map((r) => [r.productId, r]));
  const salesDays = posDays !== undefined ? parsePosSalesDaysParam(String(posDays), 7) : undefined;
  const overlaid = baseLevels.map((level) => {
    const scoped = qtyById.get(level.productId);
    if (!scoped) {
      return overlayScopedQuantities(
        level,
        {
          productId: level.productId,
          name: level.name,
          onHand: 0,
          onHandCases: 0,
          kitchenPrepQty: 0,
          productionQty: 0,
          storageQty: 0,
          isManufactured: Boolean(level.isManufactured),
          hasStockHistory: false,
          posSoldInWindow: 0,
          expiredFloorQty: 0,
        },
        salesDays
      );
    }
    return overlayScopedQuantities(level, scoped, salesDays);
  });
  const shelfDates = await loadOperationalLotShelfDates(
    scope,
    overlaid.map((row) => row.productId)
  );
  const withShelf = overlaid.map((level) =>
    applyScopedLotShelfFields(level, shelfDates.get(level.productId), defaults.pullDays)
  );
  return attachFloorDepartmentBreakdowns(withShelf, scope);
}

export async function getOperationalStockLevels(
  scope: OperationalStoreScope,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  if (!scope.multiStore) return getStockLevels(options);
  return mergeScopedLevels(scope, options);
}

export async function getOperationalStockLevelsWithPosSales(
  scope: OperationalStoreScope,
  lookbackDays: number,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  if (!scope.multiStore) return getStockLevelsWithPosSales(lookbackDays, options);
  return mergeScopedLevels(scope, options, lookbackDays);
}

export async function getOperationalStockLevel(
  scope: OperationalStoreScope,
  productId: string
): Promise<StockLevel> {
  if (!scope.multiStore) return getStockLevel(productId);
  const [base, scopedRows, defaults] = await Promise.all([
    getStockLevel(productId),
    queryScopedQuantityRows(scope, productId),
    loadStockDefaults(),
  ]);
  const scoped = scopedRows[0];
  const overlaid = !scoped
    ? overlayScopedQuantities(base, {
        productId,
        name: base.name,
        onHand: 0,
        onHandCases: 0,
        kitchenPrepQty: 0,
        productionQty: 0,
        storageQty: 0,
        isManufactured: Boolean(base.isManufactured),
        hasStockHistory: false,
        expiredFloorQty: 0,
      })
    : overlayScopedQuantities(base, scoped);
  const shelfDates = await loadOperationalLotShelfDates(scope, [productId]);
  const withShelf = applyScopedLotShelfFields(
    overlaid,
    shelfDates.get(productId),
    defaults.pullDays
  );
  const [withBreakdown] = await attachFloorDepartmentBreakdowns([withShelf], scope);
  return withBreakdown;
}

export async function lookupOperationalOnHand(
  scope: OperationalStoreScope,
  itemName: string
): Promise<OnHandLookup> {
  if (!scope.multiStore) return lookupOnHand(itemName);
  const trimmed = itemName.trim();
  if (!trimmed) {
    return { matched: false, productId: null, productName: null, onHand: 0 };
  }
  const needle = trimmed.toLowerCase();
  const [catalog, prefixHits] = await Promise.all([
    getCatalogProductNames(),
    prisma.product.findMany({
      where: {
        isManufactured: false,
        catalogActive: true,
        name: { contains: needle, mode: 'insensitive' },
      },
      select: { id: true, name: true },
      take: 40,
    }),
  ]);
  const candidatePool =
    prefixHits.length > 0
      ? prefixHits
      : catalog.length <= 600
        ? catalog
        : catalog.filter((row) => row.name.toLowerCase().includes(needle.slice(0, 24)));
  const match = matchProduct(trimmed, candidatePool.length > 0 ? candidatePool : catalog);
  if (!match) {
    return { matched: false, productId: null, productName: null, onHand: 0 };
  }
  const storeWhere = operationalStoreWhere(scope);
  const aggregation = await prisma.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        {
          productId: match.id,
          OR: [
            { toLocation: InventoryLocation.Retail_Floor, qtyChange: { gt: 0 } },
            { fromLocation: InventoryLocation.Retail_Floor, qtyChange: { lt: 0 } },
          ],
        },
        ...(storeWhere ? [storeWhere] : []),
      ],
    },
    _sum: { qtyChange: true },
  });
  const onHand = Number((aggregation._sum.qtyChange ?? 0).toFixed(2));
  return {
    matched: true,
    productId: match.id,
    productName: match.name,
    onHand,
  };
}

export async function listOperationalOpenInventoryLots(
  scope: OperationalStoreScope,
  productId: string
): Promise<OpenLotRow[]> {
  if (!scope.multiStore) return listOpenInventoryLots(productId);
  const extra = operationalStoreWhere(scope);
  const lots = await prisma.inventoryLot.findMany({
    where: {
      productId,
      qtyRemaining: { gt: 0 },
      ...(extra ?? {}),
    },
    orderBy: [{ receivedAt: 'asc' }, { expirationDate: 'asc' }],
    select: {
      id: true,
      location: true,
      qtyRemaining: true,
      receivedAt: true,
      expirationDate: true,
    },
  });
  return lots.map((lot) => ({
    id: lot.id,
    location: lot.location,
    qtyRemaining: lot.qtyRemaining,
    receivedAt: lot.receivedAt.toISOString(),
    expirationDate: lot.expirationDate?.toISOString() ?? null,
  }));
}