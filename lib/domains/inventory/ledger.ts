import { storeIdForWrite } from "@/lib/domains/stores/storeStamp";
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import {
  Prisma,
  PrismaClient,
  InventoryLocation,
  TransactionType,
  UnitType,
  InventoryTransaction,
} from '@prisma/client';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { isLedgerIdempotencyConflict } from '@/lib/domains/inventory/idempotencyConflict';
import {
  claimBundleSaleReplay,
  SalePayloadConflictError,
  SaleReplayUnavailableError,
} from '@/lib/domains/inventory/saleIdempotency';
import { volumetricScrapSqlPredicate } from '@/lib/domains/inventory/volumetricScrapLedger';
import {
  consumeLotsFifo,
  createLotOnReceive,
  lockProductInventory,
  LotAllocationError,
} from '@/lib/domains/inventory/lots';
import {
  recordLotConsumptions,
  resolveConsumedUnitCostForStore,
} from '@/lib/domains/inventory/lotConsumptionLog';
import { planTransferLotReconciliation } from '@/lib/domains/inventory/negativeStockReconcile';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  computeWastePct,
  kpiLookbackRange,
  MIN_GROSS_SALES_FOR_WASTE_RATIO,
} from '@/lib/domains/stats/wasteKpi';
import { fromCents } from '@/lib/utils/money';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import {
  mergeInventoryTransactionWhere,
  statsScopeCacheKey,
  statsStoreSql,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';
import {
  describeWasteFormulaBreakdown,
  scrapBucketInputsFromSettings,
  scrapDollarsPerBucket,
  scrapTotalsForBucketCount,
  wasteNumeratorDollars,
  type ScrapBucketInputs,
} from '@/lib/domains/stats/scrapBucketEconomics';

import { prisma } from '@/lib/db/prisma';
import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import {
  allocateBundleRealizedRevenue,
  legacySaleDisclosure,
  sumRecognizedGrossSales,
} from '@/lib/domains/inventory/saleRevenue';

export { prisma } from '@/lib/db/prisma';

// ============================================================================
// Custom Domain Error & Strict Interfaces
// ============================================================================

export class InventoryLedgerError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(message: string, code: string = 'LEDGER_ERROR', statusCode: number = 400, details?: unknown) {
    super(message);
    this.name = 'InventoryLedgerError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface ExecuteBundleSaleOptions {
  quantitySold?: number;
  staffId?: string;
  fromLocation?: InventoryLocation;
  allowNegativeStock?: boolean;
  /** Join a caller-owned transaction. Caller invalidates caches after commit. */
  db?: Prisma.TransactionClient;
  /** `sale:staff:<clientMutationId>`. Inserted in the same transaction as the sale rows. */
  idempotencyKey?: string;
  /** When set, scopes lot consumption to this store in multi-store mode. */
  storeId?: string | null;
  /** Ledger timestamp. Omitted sales keep the database default. */
  soldAt?: Date;
  /** Actual line total charged. When set, replaces bundle.bundlePrice × quantity. */
  chargedRevenue?: number;
  /** External POS line id used as the ledger reference when set. */
  externalLogId?: string;
}

export interface ExplodedComponentDeduction {
  productId: string;
  productName: string;
  unitType: UnitType;
  qtyDeducted: number;
  unitCostAtTime: number;
  lineCogs: number;
  transactionId: string;
}

export interface BundleSaleExecutionResult {
  bundleId: string;
  bundleName: string;
  bundleSku: string;
  externalRef: string;
  quantitySold: number;
  bundleGrossRevenue: number;
  totalExplodedCogs: number;
  realizedGrossMarginPct: number;
  deductions: ExplodedComponentDeduction[];
  transactions: InventoryTransaction[];
  executedAt: string;
  idempotent?: boolean;
}

export interface WasteCalculationOptions {
  startDate?: Date;
  endDate?: Date;
  /**
   * When true, `endDate` is exclusive. The default lookback stays inclusive
   * (`timestamp <= endDate`). A store range passes the half-open end.
   */
  endExclusive?: boolean;
  /**
   * Optional additional count of 20L volumetric scrap buckets to include in the calculation
   * on top of any volumetric scrap entries already persisted in Inventory_Transactions.
   */
  additionalScrapBuckets?: number;
}

export interface WasteKpiReport {
  /** Real-time waste percentage (0 - 100), or null when sales data is too thin to ratio */
  wastePct: number | null;
  /** Raw decimal ratio before multiplying by 100, e.g. 0.0214 */
  wasteRatio: number;
  /** Configured store target waste percentage from StoreSetting (e.g. 2.5%) */
  targetWastePct: number;
  /** True if wastePct > targetWastePct */
  isExceedingTarget: boolean;
  /** KPI Traffic Light status for Phase 4 Dashboard */
  trafficLightStatus: 'GREEN' | 'RED_BLINKING';
  /** Monetary value ($) of discrete discarded items (TransactionType.Waste) */
  totalDiscardValue: number;
  /** Monetary value ($) of volumetric kitchen scraps (Buckets * Volume_L * Weight_kg/L * Cost/kg) */
  volumetricScrapValue: number;
  /** Number of volumetric scrap buckets accounted for */
  volumetricScrapBucketsCount: number;
  /** Combined waste numerator: totalDiscardValue + volumetricScrapValue ($) */
  totalWasteValue: number;
  /**
   * Gross sales denominator ($) from Sale and POS_Sale lines that stored
   * realized revenue when they were written. Legacy lines with no recorded
   * price are omitted. Markdown revenue loss is not included.
   */
  grossSalesRevenue: number;
  /** Negative Sale/POS_Sale lines in the window whose original price is unknown. */
  legacyUnpricedSaleCount: number;
  /** Absolute quantity on those legacy lines. */
  legacyUnpricedSaleUnits: number;
  /** Human-readable mathematical audit string */
  formulaBreakdown: string;
  /** Store defaults used to price each volumetric bucket log */
  scrapBucketInputs: {
    volumeL: number;
    densityKgPerL: number;
    costPerKg: number;
    kgPerBucket: number;
    dollarsPerBucket: number;
  };
}

// Prefix used in `referenceId` to distinguish volumetric kitchen scrap bucket logs
export const VOLUMETRIC_SCRAP_REF_PREFIX = 'VOL-SCRAP-BUCKET';

/** Internal catalog-merge transfers; excluded from vendor receive MAC. */
export const CATALOG_MERGE_REF_PREFIX = 'merge:';

export function excludeCatalogMergeFromMacReceive(): {
  OR: Array<{ referenceId: null } | { NOT: { referenceId: { startsWith: string } } }>;
} {
  return {
    OR: [{ referenceId: null }, { NOT: { referenceId: { startsWith: CATALOG_MERGE_REF_PREFIX } } }],
  };
}

/**
 * Stock sums ignore volumetric scrap rows.
 * New rows store the bucket count with `qtyChange` 0. Older rows stored a
 * positive quantity on an arbitrary SKU. Excluding the reference prefix
 * corrects those historical quantities without rewriting them.
 * Null reference ids stay in the sum.
 */
export function excludeVolumetricScrapFromStock(): {
  OR: Array<
    | { referenceId: null }
    | { NOT: { referenceId: { startsWith: string } } }
  >;
} {
  return {
    OR: [
      { referenceId: null },
      { NOT: { referenceId: { startsWith: VOLUMETRIC_SCRAP_REF_PREFIX } } },
    ],
  };
}

// ============================================================================
// 1. getCurrentStock(productId, location)
// ============================================================================

/**
 * Calculates the real-time stock of a Product strictly from the immutable ledger
 * using Prisma `aggregate({ _sum: { qtyChange: true } })`.
 *
 * - Rule Compliance: Never reads a static stock column.
 * - Location Filtering:
 *   - When `location` is provided (e.g. `Retail_Floor` or `Kitchen_Prep`), sums all
 *     positive inflows (`toLocation = location AND qtyChange > 0`) and negative outflows
 *     (`fromLocation = location AND qtyChange < 0`) in a single Prisma SUM aggregation.
 *   - When `location` is omitted, sums `qtyChange` across all store locations.
 */
/** Floor + deli on-hand in one aggregation (admin case override hot path). */
export async function readShelfOnHandPair(
  productId: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
): Promise<{ floor: number; deli: number }> {
  const rows = await client.$queryRaw<Array<{ floor: number; deli: number }>>`
    SELECT
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS floor,
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS deli
    FROM "Inventory_Transactions" t
    WHERE t."Product_ID" = ${productId.trim()}
      AND (
        t."Reference_ID" IS NULL
        OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`}
      )
  `;
  const row = rows[0];
  return {
    floor: Number((row?.floor ?? 0).toFixed(4)),
    deli: Number((row?.deli ?? 0).toFixed(4)),
  };
}

export async function getCurrentStock(
  productId: string,
  location?: InventoryLocation,
  client: Prisma.TransactionClient | PrismaClient = prisma
): Promise<number> {
  if (!productId || typeof productId !== 'string' || !productId.trim()) {
    throw new InventoryLedgerError(
      'A valid productId is required to calculate current stock.',
      'INVALID_PRODUCT_ID',
      400
    );
  }

  try {
    const aggregation = await client.inventoryTransaction.aggregate({
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          location
            ? {
                productId: productId.trim(),
                OR: [
                  // Inflows entering this specific location
                  { toLocation: location, qtyChange: { gt: 0 } },
                  // Outflows leaving this specific location
                  { fromLocation: location, qtyChange: { lt: 0 } },
                ],
              }
            : {
                productId: productId.trim(),
              },
        ],
      },
      _sum: {
        qtyChange: true,
      },
    });

    const rawStock = aggregation._sum.qtyChange ?? 0;
    return Number(rawStock.toFixed(4));
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    throw new InventoryLedgerError(
      `Failed to aggregate ledger stock for product "${productId}"${
        location ? ` at location "${location}"` : ''
      }: ${error instanceof Error ? error.message : String(error)}`,
      'STOCK_AGGREGATION_FAILED',
      500
    );
  }
}

// ============================================================================
// 2. getMovingAverageCost(productId)
// ============================================================================

/**
 * Weighted unit cost. `includeZeroCost` keeps Receive rows at cost 0.
 * Positive-inflow fallback requires a strictly positive unit cost.
 * Logs must already be in timestamp order when the caller needs the
 * single-product sum to match this batch sum.
 */
function weightedUnitCost(
  logs: ReadonlyArray<{ qtyChange: number; unitCostAtTime: number }>,
  includeZeroCost: boolean
): number | null {
  let totalCost = 0;
  let totalQty = 0;
  for (const log of logs) {
    if (!(log.qtyChange > 0)) continue;
    if (includeZeroCost) {
      if (log.unitCostAtTime < 0) continue;
    } else if (!(log.unitCostAtTime > 0)) continue;
    totalCost += log.qtyChange * log.unitCostAtTime;
    totalQty += log.qtyChange;
  }
  if (!(totalQty > 0)) return null;
  return Number((totalCost / totalQty).toFixed(4));
}

const MAC_TIME_ORDER = [{ timestamp: 'asc' as const }, { id: 'asc' as const }];

/**
 * Computes the dynamic Weighted Moving Average Cost (MAC) per unit for a Product
 * based on historical `Receive` transactions in `InventoryTransaction`.
 *
 * Formula:
 *   MAC = SUM(qtyChange_i * unitCostAtTime_i) / SUM(qtyChange_i)
 *   for all transactions where Transaction_Type = 'Receive' and Qty_Change > 0.
 *
 * Fallback hierarchy if no `Receive` logs exist yet:
 *   1. Positive manufacturing/rescue inflows with a positive `unitCostAtTime`.
 *   2. The product's baseline `standardCost` in the `Product` catalog.
 */
export async function getMovingAverageCost(
  productId: string,
  client: Prisma.TransactionClient | PrismaClient = prisma,
  storeScope?: OperationalStoreScope
): Promise<number> {
  if (!productId || typeof productId !== 'string' || !productId.trim()) {
    throw new InventoryLedgerError(
      'A valid productId is required to calculate moving average cost.',
      'INVALID_PRODUCT_ID',
      400
    );
  }

  const normalizedProductId = productId.trim();
  const storeFilter = storeScope?.multiStore ? operationalStoreWhere(storeScope) : undefined;

  try {
    // Fetch historical reception logs for this product
    const receiveLogs = await client.inventoryTransaction.findMany({
      where: storeFilter
        ? {
            AND: [
              {
                productId: normalizedProductId,
                transactionType: TransactionType.Receive,
                qtyChange: { gt: 0 },
                ...excludeCatalogMergeFromMacReceive(),
              },
              storeFilter,
            ],
          }
        : {
            productId: normalizedProductId,
            transactionType: TransactionType.Receive,
            qtyChange: { gt: 0 },
            ...excludeCatalogMergeFromMacReceive(),
          },
      select: {
        qtyChange: true,
        unitCostAtTime: true,
      },
      orderBy: MAC_TIME_ORDER,
    });

    const receiveMac = weightedUnitCost(receiveLogs, true);
    if (receiveMac != null) return receiveMac;

    // Secondary check: positive inflows from Kitchen Manufacturing / Rescue batches
    const positiveInflows = await client.inventoryTransaction.findMany({
      where: storeFilter
        ? {
            AND: [
              {
                productId: normalizedProductId,
                qtyChange: { gt: 0 },
                unitCostAtTime: { gt: 0 },
              },
              storeFilter,
            ],
          }
        : {
            productId: normalizedProductId,
            qtyChange: { gt: 0 },
            unitCostAtTime: { gt: 0 },
          },
      select: {
        qtyChange: true,
        unitCostAtTime: true,
      },
      orderBy: MAC_TIME_ORDER,
    });

    const inflowMac = weightedUnitCost(positiveInflows, false);
    if (inflowMac != null) return inflowMac;

    // Final fallback: Product catalog standardCost
    const product = await client.product.findUnique({
      where: { id: normalizedProductId },
      select: { id: true, standardCost: true },
    });

    if (!product) {
      throw new InventoryLedgerError(
        `Product "${normalizedProductId}" does not exist in catalog.`,
        'PRODUCT_NOT_FOUND',
        404
      );
    }

    return Number((product.standardCost ?? 0).toFixed(4));
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    throw new InventoryLedgerError(
      `Failed to compute moving average cost for product "${normalizedProductId}": ${
        error instanceof Error ? error.message : String(error)
      }`,
      'MAC_CALCULATION_FAILED',
      500
    );
  }
}

export type MovingAverageCostMapOptions = {
  /**
   * Follow getMovingAverageCost: positive inflows, then catalog standard cost.
   * Invoice guardrails leave this off and fall straight through to standard cost.
   */
  includePositiveInflowFallback?: boolean;
};

function macByProduct(
  logs: ReadonlyArray<{ productId: string; qtyChange: number; unitCostAtTime: number }>,
  includeZeroCost: boolean
): Map<string, number> {
  const grouped = new Map<string, Array<{ qtyChange: number; unitCostAtTime: number }>>();
  for (const log of logs) {
    const rows = grouped.get(log.productId);
    if (rows) rows.push(log);
    else grouped.set(log.productId, [log]);
  }
  const result = new Map<string, number>();
  for (const [productId, rows] of grouped) {
    const mac = weightedUnitCost(rows, includeZeroCost);
    if (mac != null) result.set(productId, mac);
  }
  return result;
}

/** Batch MAC for invoice guardrails (one receive query + one product fallback query). */
export async function getMovingAverageCostMap(
  productIds: string[],
  client: Prisma.TransactionClient | PrismaClient = prisma,
  options?: MovingAverageCostMapOptions,
  storeScope?: OperationalStoreScope
): Promise<Map<string, number>> {
  const ids = [...new Set(productIds.map((id) => id.trim()).filter(Boolean))];
  const result = new Map<string, number>();
  if (ids.length === 0) return result;

  const includeInflows = options?.includePositiveInflowFallback === true;
  const storeFilter = storeScope?.multiStore ? operationalStoreWhere(storeScope) : undefined;
  const receiveLogs = await client.inventoryTransaction.findMany({
    where: storeFilter
      ? {
          AND: [
            {
              productId: { in: ids },
              transactionType: TransactionType.Receive,
              qtyChange: { gt: 0 },
              ...excludeCatalogMergeFromMacReceive(),
            },
            storeFilter,
          ],
        }
      : {
          productId: { in: ids },
          transactionType: TransactionType.Receive,
          qtyChange: { gt: 0 },
          ...excludeCatalogMergeFromMacReceive(),
        },
    select: {
      productId: true,
      qtyChange: true,
      unitCostAtTime: true,
    },
    ...(includeInflows ? { orderBy: MAC_TIME_ORDER } : {}),
  });

  for (const [productId, mac] of macByProduct(receiveLogs, true)) {
    result.set(productId, mac);
  }

  let missing = ids.filter((id) => !result.has(id));
  if (includeInflows && missing.length > 0) {
    const inflows = await client.inventoryTransaction.findMany({
      where: storeFilter
        ? {
            AND: [
              {
                productId: { in: missing },
                qtyChange: { gt: 0 },
                unitCostAtTime: { gt: 0 },
              },
              storeFilter,
            ],
          }
        : {
            productId: { in: missing },
            qtyChange: { gt: 0 },
            unitCostAtTime: { gt: 0 },
          },
      select: {
        productId: true,
        qtyChange: true,
        unitCostAtTime: true,
      },
      orderBy: MAC_TIME_ORDER,
    });
    for (const [productId, mac] of macByProduct(inflows, false)) {
      result.set(productId, mac);
    }
    missing = ids.filter((id) => !result.has(id));
  }

  if (missing.length > 0) {
    const products = await client.product.findMany({
      where: { id: { in: missing } },
      select: { id: true, standardCost: true },
    });
    for (const product of products) {
      result.set(product.id, Number((product.standardCost ?? 0).toFixed(4)));
    }
  }

  return result;
}

// ============================================================================
// 3. executeBundleSale(bundleId, externalRef, options)
// ============================================================================

/**
 * Virtual Kitting "Explode" Engine:
 * When a Bundle is sold at the POS, it does not deduct a static bundle inventory.
 * Instead, it explodes the `Bundle` into its raw `BundleItem` components and atomically
 * records negative `POS_Sale` transactions in `InventoryTransaction` for each raw product.
 *
 * @param bundleId    Internal `Bundle.id` OR `Bundle.bundleSku`
 * @param externalRef External POS receipt/transaction reference (optional)
 * @param options     Optional quantity multiplier, staffId, or source location
 */
export async function executeBundleSale(
  bundleId: string,
  externalRef?: string,
  options?: ExecuteBundleSaleOptions
): Promise<BundleSaleExecutionResult> {
  if (!bundleId || typeof bundleId !== 'string' || !bundleId.trim()) {
    throw new InventoryLedgerError(
      'A valid bundleId or bundleSku is required to execute a Virtual Kitting sale.',
      'INVALID_BUNDLE_ID',
      400
    );
  }

  const normalizedIdentifier = bundleId.trim();
  const quantitySold = options?.quantitySold ?? 1;

  if (quantitySold <= 0 || Number.isNaN(quantitySold)) {
    throw new InventoryLedgerError(
      `Bundle quantitySold must be greater than 0 (received: ${quantitySold}).`,
      'INVALID_BUNDLE_QUANTITY',
      400
    );
  }

  const sourceLocation = options?.fromLocation ?? InventoryLocation.Retail_Floor;
  const staffId = options?.staffId ?? 'POS_VIRTUAL_KITTING';
  const client = options?.db ?? prisma;

  try {
    // 1. Lookup Bundle by ID or SKU along with its component items
    const bundle = await client.bundle.findFirst({
      where: {
        OR: [{ id: normalizedIdentifier }, { bundleSku: normalizedIdentifier }],
      },
      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    if (!bundle) {
      throw new InventoryLedgerError(
        `Bundle "${normalizedIdentifier}" was not found.`,
        'BUNDLE_NOT_FOUND',
        404
      );
    }

    if (!bundle.isActive) {
      throw new InventoryLedgerError(
        `Bundle "${bundle.name}" (${bundle.bundleSku}) is currently inactive.`,
        'BUNDLE_INACTIVE',
        422
      );
    }

    if (bundle.items.length === 0) {
      throw new InventoryLedgerError(
        `Bundle "${bundle.name}" (${bundle.bundleSku}) has no component items configured.`,
        'EMPTY_BUNDLE_BOM',
        422
      );
    }

    const referenceCode =
      options?.externalLogId?.trim() ||
      externalRef?.trim() ||
      options?.idempotencyKey ||
      `POS-KIT-${bundle.bundleSku}-${Date.now()}`;
    const allowNegative = options?.allowNegativeStock === true;
    const chargedRevenue =
      options?.chargedRevenue != null && Number.isFinite(options.chargedRevenue)
        ? Number(options.chargedRevenue.toFixed(2))
        : null;
    const bundleGrossRevenue =
      chargedRevenue ?? Number((bundle.bundlePrice * quantitySold).toFixed(2));

    const bundleWriteCtx = await resolveOperationalWriteStoreContext(options?.storeId);

    // 2. Pre-calculate Moving Average Cost (MAC) & optionally verify stock for each component
    const componentPlans: Array<{
      productId: string;
      productName: string;
      unitType: UnitType;
      qtyToDeduct: number;
      unitCostAtTime: number;
      lineCogs: number;
      retailPrice: number | null;
      standardCost: number | null;
    }> = [];

    for (const bundleItem of bundle.items) {
      const qtyToDeduct = Number((bundleItem.quantity * quantitySold).toFixed(4));

      const unitCostAtTime = await getMovingAverageCost(
        bundleItem.productId,
        client,
        bundleWriteCtx.storeScope
      );
      const lineCogs = Number((qtyToDeduct * unitCostAtTime).toFixed(4));

      componentPlans.push({
        productId: bundleItem.productId,
        productName: bundleItem.product.name,
        unitType: bundleItem.product.unitType,
        qtyToDeduct,
        unitCostAtTime,
        lineCogs,
        retailPrice: bundleItem.product.retailPrice,
        standardCost: bundleItem.product.standardCost,
      });
    }

    const realizedRevenue = allocateBundleRealizedRevenue({
      bundlePrice: chargedRevenue ?? bundle.bundlePrice,
      quantitySold: chargedRevenue != null ? 1 : quantitySold,
      components: componentPlans.map((plan) => ({
        qty: plan.qtyToDeduct,
        retailPrice: plan.retailPrice,
        standardCost: plan.standardCost,
      })),
    });
    if (realizedRevenue.length !== componentPlans.length) {
      throw new InventoryLedgerError(
        'Bundle revenue allocation did not match component lines.',
        'BUNDLE_REVENUE_ALLOCATION',
        500
      );
    }
    const pricedPlans = componentPlans.map((plan, index) => {
      const recorded = realizedRevenue[index];
      if (!recorded) {
        throw new InventoryLedgerError(
          'Bundle revenue allocation did not match component lines.',
          'BUNDLE_REVENUE_ALLOCATION',
          500
        );
      }
      return { ...plan, recorded };
    });

    // 3. Execute atomic ledger + FIFO lot write for all exploded components.
    // Lock order is product id. The allocation stays on the plan object so the
    // sort cannot attach one component's revenue to another.
    const claimReplay = () =>
      claimBundleSaleReplay(prisma, {
        referenceId: referenceCode,
        idempotencyKey: options?.idempotencyKey,
        quantitySold,
        bundle,
      });

    if (!options?.db && options?.idempotencyKey) {
      const prior = await prisma.ledgerIdempotencyKey.findUnique({
        where: { key: options.idempotencyKey },
      });
      if (prior) return claimReplay();
    }

    const writeBundle = async (tx: Prisma.TransactionClient) => {
      if (options?.idempotencyKey) {
        await tx.ledgerIdempotencyKey.create({ data: { key: options.idempotencyKey } });
      }
      const rows: InventoryTransaction[] = [];
      const ordered = [...pricedPlans].sort((a, b) => a.productId.localeCompare(b.productId));
      for (const [index, plan] of ordered.entries()) {
        const allocations = await consumeLotsFifo(tx, {
          productId: plan.productId,
          location: sourceLocation,
          qty: plan.qtyToDeduct,
          allowShort: allowNegative,
          excludeExpired: true,
          storeScope: bundleWriteCtx.storeScope,
        });
        const componentUnitCost = await resolveConsumedUnitCostForStore(tx, {
          productId: plan.productId,
          allocations,
          storeScope: bundleWriteCtx.storeScope,
          fallbackStandardCost: plan.unitCostAtTime,
        });
        const lineCogs = Number((Math.abs(plan.qtyToDeduct) * componentUnitCost).toFixed(4));
        plan.unitCostAtTime = componentUnitCost;
        plan.lineCogs = lineCogs;
        const catalogPlan = componentPlans.find((row) => row.productId === plan.productId);
        if (catalogPlan) {
          catalogPlan.unitCostAtTime = componentUnitCost;
          catalogPlan.lineCogs = lineCogs;
        }
        const stampedStoreId = bundleWriteCtx.storeId ?? (await storeIdForWrite()) ?? undefined;
        const row = await tx.inventoryTransaction.create({
            data: {
              storeId: stampedStoreId,
              productId: plan.productId,
              staffId,
              qtyChange: -Math.abs(plan.qtyToDeduct),
              transactionType: TransactionType.POS_Sale,
              fromLocation: sourceLocation,
              toLocation: InventoryLocation.Customer_Out,
              unitCostAtTime: componentUnitCost,
              realizedUnitPrice: plan.recorded.realizedUnitPrice,
              realizedLineRevenue: plan.recorded.realizedLineRevenue,
              referenceId: referenceCode,
              extendedRevenue: index === 0 ? bundleGrossRevenue : null,
              ...(options?.soldAt ? { timestamp: options.soldAt } : {}),
              notes: `Virtual Kitting Explode [${bundle.bundleSku}]: ${bundle.name} (x${quantitySold})`,
            },
          });
        if (allocations.length > 0) {
          await recordLotConsumptions(tx, {
            transactionId: row.id,
            productId: plan.productId,
            storeId: stampedStoreId ?? null,
            allocations,
          });
        }
        rows.push(row);
      }
      return rows;
    };

    let createdTransactions: InventoryTransaction[];
    try {
      createdTransactions = options?.db
        ? await writeBundle(options.db)
        : await prisma.$transaction(writeBundle);
    } catch (error) {
      if (options?.idempotencyKey && !options.db && isLedgerIdempotencyConflict(error)) {
        return claimReplay();
      }
      throw error;
    }
    if (!options?.db) invalidateInventoryCaches();

    // 4. Build execution summary
    const txByProduct = new Map(createdTransactions.map((row) => [row.productId, row]));
    const deductions: ExplodedComponentDeduction[] = componentPlans.map((plan) => ({
      productId: plan.productId,
      productName: plan.productName,
      unitType: plan.unitType,
      qtyDeducted: plan.qtyToDeduct,
      unitCostAtTime: plan.unitCostAtTime,
      lineCogs: plan.lineCogs,
      transactionId: txByProduct.get(plan.productId)?.id ?? '',
    }));

    const totalExplodedCogs = Number(
      deductions.reduce((acc, item) => acc + item.lineCogs, 0).toFixed(2)
    );
    const realizedGrossMarginPct =
      bundleGrossRevenue > 0
        ? Number(
            (((bundleGrossRevenue - totalExplodedCogs) / bundleGrossRevenue) * 100).toFixed(2)
          )
        : 0;

    return {
      bundleId: bundle.id,
      bundleName: bundle.name,
      bundleSku: bundle.bundleSku,
      externalRef: referenceCode,
      quantitySold,
      bundleGrossRevenue,
      totalExplodedCogs,
      realizedGrossMarginPct,
      deductions,
      transactions: createdTransactions,
      executedAt: (options?.soldAt ?? new Date()).toISOString(),
      idempotent: false,
    };
  } catch (error) {
    if (
      error instanceof InventoryLedgerError ||
      error instanceof SalePayloadConflictError ||
      error instanceof SaleReplayUnavailableError
    ) {
      throw error;
    }
    if (error instanceof LotAllocationError) {
      throw new InventoryLedgerError(error.message, 'INSUFFICIENT_COMPONENT_STOCK', 409);
    }
    throw new InventoryLedgerError(
      `Failed to execute Virtual Kitting sale for bundle "${normalizedIdentifier}": ${
        error instanceof Error ? error.message : String(error)
      }`,
      'BUNDLE_EXECUTION_FAILED',
      500
    );
  }
}

/**
 * Waste % from ledger totals only: (discard $ + volumetric scrap $) / recognized
 * Sale and POS_Sale revenue. Markdown loss and the legacy InventoryItem table
 * are not inputs.
 */
export function wasteKpiFromLedgerTotals(input: {
  discardValue: number;
  volumetricScrapValue: number;
  volumetricScrapBucketsCount: number;
  grossSalesRevenue: number;
  targetWastePct: number;
  legacyUnpricedSaleCount: number;
  legacyUnpricedSaleUnits: number;
  scrapInputs: ScrapBucketInputs;
}): WasteKpiReport {
  const roundedDiscardValue = Number(input.discardValue.toFixed(2));
  const roundedVolumetricValue = Number(input.volumetricScrapValue.toFixed(2));
  const totalWasteValue = wasteNumeratorDollars(roundedDiscardValue, roundedVolumetricValue);
  const roundedGrossSales = input.grossSalesRevenue;
  const wastePct = computeWastePct(totalWasteValue, roundedGrossSales);
  const wasteRatio = wastePct === null ? 0 : Number((wastePct / 100).toFixed(4));
  const isExceedingTarget = wastePct !== null && wastePct > input.targetWastePct;
  const formulaBreakdown = describeWasteFormulaBreakdown({
    discard: roundedDiscardValue,
    scrap: roundedVolumetricValue,
    sales: roundedGrossSales,
    wastePct,
    targetPct: input.targetWastePct,
    minSalesForRatio: MIN_GROSS_SALES_FOR_WASTE_RATIO,
  });
  const legacyDisclosure = legacySaleDisclosure(
    input.legacyUnpricedSaleCount,
    input.legacyUnpricedSaleUnits
  );
  const oneBucket = scrapTotalsForBucketCount(1, input.scrapInputs);

  return {
    wastePct,
    wasteRatio: Number(wasteRatio.toFixed(4)),
    targetWastePct: input.targetWastePct,
    isExceedingTarget,
    trafficLightStatus: isExceedingTarget ? 'RED_BLINKING' : 'GREEN',
    totalDiscardValue: roundedDiscardValue,
    volumetricScrapValue: roundedVolumetricValue,
    volumetricScrapBucketsCount: Number(input.volumetricScrapBucketsCount.toFixed(2)),
    totalWasteValue,
    grossSalesRevenue: roundedGrossSales,
    legacyUnpricedSaleCount: input.legacyUnpricedSaleCount,
    legacyUnpricedSaleUnits: input.legacyUnpricedSaleUnits,
    formulaBreakdown: legacyDisclosure
      ? `${formulaBreakdown} ${legacyDisclosure}`
      : formulaBreakdown,
    scrapBucketInputs: {
      volumeL: input.scrapInputs.volumeL,
      densityKgPerL: input.scrapInputs.densityKgPerL,
      costPerKg: input.scrapInputs.costPerKg,
      kgPerBucket: oneBucket.totalKg,
      dollarsPerBucket: scrapDollarsPerBucket(input.scrapInputs),
    },
  };
}

// ============================================================================
// 4. calculateRealTimeWastePct(options)
// ============================================================================

/**
 * Calculates the real-time store waste KPI percentage and traffic-light state
 * strictly following the Master Development Plan formula:
 *
 *   Waste % = ((Valor Total Descarte + Valor Scraps Volumétricos) / Ventas Brutas Totales) * 100
 *
 * Where:
 * - `Valor Total Descarte`: Sum of `|Qty_Change| * Unit_Cost_At_Time` for discrete `Waste` transactions.
 *   This is physical shrink at cost. It is not markdown revenue loss.
 * - `Valor Scraps Volumétricos`: Volumetric kitchen scrap buckets converted via `StoreSetting`
 *   (`Buckets * Scrap_Bucket_Volume_L * Estimated_Weight_Per_Liter_kg * defaultScrapCostPerKg`).
 * - `Ventas Brutas Totales`: Sum of `realized_line_revenue` on negative `Sale` and `POS_Sale`
 *   rows. Legacy rows with a null price are excluded instead of revalued at the current
 *   shelf price. `MarkdownEvent.revenueImpact` is not part of this ratio.
 */
export async function calculateRealTimeWastePct(
  options?: WasteCalculationOptions,
  storeScope?: StatsStoreScope
): Promise<WasteKpiReport> {
  try {
    const defaultRange = kpiLookbackRange();
    const startDate = options?.startDate ?? defaultRange.startDate;
    const endDate = options?.endDate ?? defaultRange.endDate;
    const usingDefaultWindow = options?.startDate == null && options?.endDate == null;
    const endExclusive =
      options?.endExclusive === true ||
      (usingDefaultWindow && defaultRange.endExclusive === true);
    const wasteTimeSql = endExclusive
      ? Prisma.sql`AND t."timestamp" >= ${startDate} AND t."timestamp" < ${endDate}`
      : Prisma.sql`AND t."timestamp" >= ${startDate} AND t."timestamp" <= ${endDate}`;

    const [storeSetting, wasteAggRows, saleLines] = await Promise.all([
      findLatestStoreSetting(),
      prisma.$queryRaw<
        Array<{ discardValue: number; scrapCents: number; fallbackBuckets: number }>
      >(Prisma.sql`
        SELECT
          COALESCE(SUM(
            CASE
              WHEN ${volumetricScrapSqlPredicate('t')}
              THEN 0
              ELSE ABS(t."Qty_Change") * t."Unit_Cost_At_Time"
            END
          ), 0)::float8 AS "discardValue",
          COALESCE(SUM(
            CASE
              WHEN ${volumetricScrapSqlPredicate('t')}
                AND est.dollars IS NOT NULL
                AND est.dollars >= 0
              THEN ROUND((est.dollars * 100)::numeric)
              ELSE 0
            END
          ), 0)::float8 AS "scrapCents",
          COALESCE(SUM(
            CASE
              WHEN ${volumetricScrapSqlPredicate('t')}
                AND (est.dollars IS NULL OR est.dollars < 0)
              THEN buckets.n
              ELSE 0
            END
          ), 0)::float8 AS "fallbackBuckets"
        FROM "Inventory_Transactions" t
        LEFT JOIN LATERAL (
          SELECT
            CASE
              WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
              THEN (regexp_match(t.notes, '"estimatedDollars"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8
              ELSE NULL
            END AS dollars
        ) est ON true
        LEFT JOIN LATERAL (
          SELECT
            CASE
              WHEN t."scrap_bucket_count" IS NOT NULL AND t."scrap_bucket_count" >= 0 THEN t."scrap_bucket_count"
              WHEN ABS(t."Qty_Change") > 0 THEN ABS(t."Qty_Change")
              WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
              THEN COALESCE((regexp_match(t.notes, '"buckets"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
              ELSE COALESCE((regexp_match(COALESCE(t.notes, ''), '([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
            END AS n
        ) buckets ON true
        WHERE t."Transaction_Type" = 'Waste'
        ${wasteTimeSql}
        ${statsStoreSql(storeScope, 't')}
      `),
      prisma.inventoryTransaction.findMany({
        where: mergeInventoryTransactionWhere(
          {
            transactionType: { in: [TransactionType.Sale, TransactionType.POS_Sale] },
            qtyChange: { lt: 0 },
            timestamp: endExclusive
              ? { gte: startDate, lt: endDate }
              : { gte: startDate, lte: endDate },
          },
          storeScope
        ),
        select: {
          transactionType: true,
          qtyChange: true,
          realizedLineRevenue: true,
        },
      }),
    ]);

    const targetWastePct = storeSetting?.targetWastePct ?? 2.5;
    const scrapInputs = scrapBucketInputsFromSettings({
      scrapBucketVolumeL: storeSetting?.scrapBucketVolumeL ?? 20,
      estimatedWeightPerLiterKg: storeSetting?.estimatedWeightPerLiterKg ?? 0.65,
      defaultScrapCostPerKg: storeSetting?.defaultScrapCostPerKg ?? 3.5,
    });
    const wasteAgg = wasteAggRows[0];
    const totalDiscardValue = Number((wasteAgg?.discardValue ?? 0).toFixed(2));
    const fallbackBuckets = Number((wasteAgg?.fallbackBuckets ?? 0).toFixed(2));
    const storedScrapCents = Number(wasteAgg?.scrapCents ?? 0);
    let volumetricScrapBucketsCount = fallbackBuckets;
    let volumetricScrapValue = Number(
      (
        fromCents(storedScrapCents) +
        scrapTotalsForBucketCount(fallbackBuckets, scrapInputs).totalDollars
      ).toFixed(2)
    );

    if (options?.additionalScrapBuckets && options.additionalScrapBuckets > 0) {
      volumetricScrapBucketsCount += options.additionalScrapBuckets;
      volumetricScrapValue = Number(
        (
          fromCents(storedScrapCents) +
          scrapTotalsForBucketCount(volumetricScrapBucketsCount, scrapInputs).totalDollars
        ).toFixed(2)
      );
    }

    const recognizedSales = sumRecognizedGrossSales(saleLines);

    return wasteKpiFromLedgerTotals({
      discardValue: totalDiscardValue,
      volumetricScrapValue,
      volumetricScrapBucketsCount,
      grossSalesRevenue: recognizedSales.grossSalesRevenue,
      targetWastePct,
      legacyUnpricedSaleCount: recognizedSales.legacyUnpricedSaleCount,
      legacyUnpricedSaleUnits: recognizedSales.legacyUnpricedSaleUnits,
      scrapInputs,
    });
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    throw new InventoryLedgerError(
      `Failed to calculate real-time waste percentage: ${
        error instanceof Error ? error.message : String(error)
      }`,
      'WASTE_CALCULATION_FAILED',
      500
    );
  }
}

const wasteKpiCache = new Map<
  string,
  { at: number; gen: number; value: Promise<WasteKpiReport> }
>();
const WASTE_KPI_CACHE_MS = 30_000;

/** Default KPI window only — custom date ranges bypass cache. */
export function getCachedRealTimeWastePct(
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
): Promise<WasteKpiReport> {
  return rememberLedgerRead(
    wasteKpiCache,
    `waste-kpi-default|${statsScopeCacheKey(storeScope)}`,
    WASTE_KPI_CACHE_MS,
    () => calculateRealTimeWastePct(undefined, storeScope),
    options
  );
}

type WasteKpiBounds = { startDate: Date; endDate: Date; endExclusive: true };

/** Bounded waste KPI (30s TTL per half-open window). Omit bounds for the default lookback. */
export function getCachedRealTimeWastePctBounded(
  bounds?: WasteKpiBounds | null,
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
): Promise<WasteKpiReport> {
  if (!bounds) return getCachedRealTimeWastePct(options, storeScope);
  const key = `waste-kpi-${bounds.startDate.toISOString()}-${bounds.endDate.toISOString()}|${statsScopeCacheKey(storeScope)}`;
  return rememberLedgerRead(
    wasteKpiCache,
    key,
    WASTE_KPI_CACHE_MS,
    () => calculateRealTimeWastePct(bounds, storeScope),
    options
  );
}

/** Double-entry stock move when admin merges duplicate catalog SKUs (per location). */
export async function transferOnHandForCatalogMerge(
  tx: Prisma.TransactionClient,
  input: {
    staffId: string;
    sourceProductId: string;
    primaryProductId: string;
    sourceName: string;
    primaryName: string;
    location: InventoryLocation;
    qty: number;
    unitCost: number;
    referenceId: string;
    storeScope?: OperationalStoreScope;
    storeId?: string;
  }
): Promise<void> {
  const qty = input.qty;
  if (!(qty > 0.0001)) return;
  const unitCost = input.unitCost;
  const stampStoreId = input.storeId ?? (await storeIdForWrite()) ?? undefined;

  const allocations = await consumeLotsFifo(tx, {
    productId: input.sourceProductId,
    location: input.location,
    qty,
    unitCost,
    excludeExpired: false,
    storeScope: input.storeScope,
  });

  await lockProductInventory(tx, input.primaryProductId, input.location);
  const priorPrimaryOnHand = input.storeScope?.multiStore
    ? await readScopedLocationOnHand(
        tx,
        input.primaryProductId,
        input.location,
        input.storeScope
      )
    : await getCurrentStock(input.primaryProductId, input.location, tx);
  const planned = planTransferLotReconciliation({
    allocations,
    priorToOnHand: priorPrimaryOnHand,
  });

  for (const alloc of planned) {
    const sliceQty = alloc.qty;
    const expirationDate =
      alloc.expirationDate ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const noteOut = `Catalog merge: moved ${sliceQty} to ${input.primaryName}`;
    const noteIn = `Catalog merge: received ${sliceQty} from ${input.sourceName}`;

    const sliceUnitCost = await resolveConsumedUnitCostForStore(tx, {
      productId: input.sourceProductId,
      allocations: [alloc],
      storeScope: input.storeScope,
      fallbackStandardCost: unitCost,
    });
    const outTx = await tx.inventoryTransaction.create({
      data: {
        storeId: stampStoreId,
        productId: input.sourceProductId,
        staffId: input.staffId,
        qtyChange: -sliceQty,
        transactionType: TransactionType.Rescue,
        fromLocation: input.location,
        toLocation: input.location,
        unitCostAtTime: sliceUnitCost,
        referenceId: input.referenceId,
        expirationDate,
        notes: noteOut,
      },
    });
    await recordLotConsumptions(tx, {
      transactionId: outTx.id,
      productId: input.sourceProductId,
      storeId: stampStoreId ?? null,
      allocations: [alloc],
    });

    const createdLot = await createLotOnReceive(tx, {
      productId: input.primaryProductId,
      location: input.location,
      qty: sliceQty,
      priorOnHand: alloc.absorbed > 0 ? -alloc.absorbed : 0,
      unitCostAtTime: alloc.unitCost,
      expirationDate: alloc.expirationDate ?? expirationDate,
      receivedAt: alloc.receivedAt,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: outTx.id,
      skipLock: true,
      storeId: stampStoreId,
    });
    if (input.storeScope?.multiStore && stampStoreId && createdLot.storeId !== stampStoreId) {
      await tx.inventoryLot.update({
        where: { id: createdLot.id },
        data: { storeId: stampStoreId },
      });
    }

    await tx.inventoryTransaction.create({
      data: {
        storeId: stampStoreId,
        productId: input.primaryProductId,
        staffId: input.staffId,
        qtyChange: sliceQty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: input.location,
        unitCostAtTime: unitCost,
        referenceId: input.referenceId,
        expirationDate,
        notes: noteIn,
      },
    });
  }
}

/** Move supplier codes, barcodes, and POS mappings from the archived SKU onto the survivor. */
export async function relinkMergedCatalogProductMetadata(
  tx: Prisma.TransactionClient,
  primaryId: string,
  sourceId: string
): Promise<void> {
  const [primary, source] = await Promise.all([
    tx.product.findUnique({ where: { id: primaryId }, select: { barcode: true } }),
    tx.product.findUnique({ where: { id: sourceId }, select: { barcode: true } }),
  ]);
  if (!primary || !source) return;

  if (!primary.barcode?.trim() && source.barcode?.trim()) {
    await tx.product.update({ where: { id: sourceId }, data: { barcode: null } });
    await tx.product.update({ where: { id: primaryId }, data: { barcode: source.barcode.trim() } });
  }

  const links = await tx.supplierProductMatch.findMany({ where: { productId: sourceId } });
  for (const link of links) {
    const conflict = await tx.supplierProductMatch.findUnique({
      where: {
        supplierId_matchType_matchKey: {
          supplierId: link.supplierId,
          matchType: link.matchType,
          matchKey: link.matchKey,
        },
      },
    });
    if (conflict && conflict.id !== link.id) {
      await tx.supplierProductMatch.delete({ where: { id: link.id } });
      continue;
    }
    await tx.supplierProductMatch.update({
      where: { id: link.id },
      data: { productId: primaryId, updatedById: link.updatedById },
    });
  }

  await tx.pOSMapping.updateMany({
    where: { productId: sourceId },
    data: { productId: primaryId },
  });
}
