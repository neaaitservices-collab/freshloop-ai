import { Department, InventoryLocation, Prisma, TransactionType, UnitType } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { isLedgerIdempotencyConflict } from '@/lib/domains/inventory/idempotencyConflict';
import { parsePosSalesDaysParam, posSalesWindowStart } from '@/lib/domains/inventory/posSalesUnits';
import {
  getCurrentStock,
  InventoryLedgerError,
  prisma,
  readShelfOnHandPair,
  VOLUMETRIC_SCRAP_REF_PREFIX,
} from '@/lib/domains/inventory/ledger';
import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { normalizeYieldPct } from '@/lib/domains/manufacturing/yieldMath';
import {
  DEFAULT_PAR_CASES,
  normalizeParCases,
  resolveParCases,
  stockFromPar,
} from '@/lib/domains/inventory/parLevel';
import {
  hasOfflineMutationReference,
  offlineReferenceId,
} from '@/lib/domains/inventory/offlineMutation';
import {
  alignLotsToLedger,
  consumeLotsFifo,
  createLotOnReceive,
  lockProductInventory,
  type LotTx,
} from '@/lib/domains/inventory/lots';
import {
  recordLotConsumptions,
  resolveConsumedUnitCostForStore,
} from '@/lib/domains/inventory/lotConsumptionLog';
import {
  readLockedWasteMoveQuantity,
  resolveWasteWriteStoreContext,
} from '@/lib/domains/inventory/wasteMoveStoreScope';
import {
  assertReceivingDeliveryOwnedByWriteStore,
  operationalStoreOwnsRow,
  readScopedLocationOnHand,
  readScopedShelfOnHandPair,
  resolveOperationalWriteStoreContext,
  transferLotsFifoForStore,
} from '@/lib/domains/stores/operationalWriteStoreScope';
import { attachFloorDepartmentBreakdowns } from '@/lib/domains/inventory/floorDepartmentBreakdown';
import { assertProductionMoveWithinAvailable } from '@/lib/domains/inventory/productionDepartmentTransfers';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { markdownRevenueImpact } from '@/lib/utils/money';
import { listCatalogUnits } from '@/lib/domains/catalog/unitCatalog';
import { pricingUnitsIssue, resolveStoredCatalogUnit } from '@/lib/domains/receiving/pricingUnits';
import {
  countWeightPairAllowed,
  crossTypeSellableMultiplier,
  isCountWeightPair,
} from '@/lib/domains/inventory/countWeightConversion';
import {
  YieldPricingError,
  roundYieldMultiplier,
  unitCostChangeWarning,
  unitTypeForMeasure,
  validateYieldInputs,
} from '@/lib/domains/receiving/units';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import {
  guardLotUnitCost,
  resolveSafeReceivingUnitCost,
} from '@/lib/domains/receiving/unitCostGuard';
import {
  shouldPreserveCasePackOnWeighedReceipt,
  weighedLineUnitFromPost,
} from '@/lib/domains/receiving/weighedInvoiceLine';
import {
  detectPackSizeMismatch,
  PACK_CHANGE_CONFIRMATION_REQUIRED_CODE,
  parsePackChangeChoice,
  unitCostRoundsToZero,
  type PackChangeChoice,
} from '@/lib/domains/receiving/packChangeGuard';
import { torontoYmd } from '@/lib/domains/stats/storeTime';
import {
  SUB_INVENTORY_STOCK_EPS,
  filterLevelsWithAnyStock,
} from '@/lib/domains/inventory/subInventoryView';
import {
  buildVolumetricScrapNotes,
  serializeVolumetricScrapNotes,
} from '@/lib/domains/inventory/volumetricScrapLedger';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import { departmentIdColumns, resolveItemDepartment } from '@/lib/domains/catalog/departmentRef';
import {
  loadDepartmentWriteRefs,
  planDepartmentWrite,
} from '@/lib/domains/inventory/departmentWrite';
import {
  loadDepartmentCodeMap,
  loadDepartmentRefState,
} from '@/lib/domains/catalog/departmentRefStore';
import {
  resolveEffectiveShelfLifeSettings,
  type DepartmentShelfLifeDefaults,
} from '@/lib/domains/inventory/effectiveShelfLifeSettings';
import {
  departmentDefaultsForProduct,
  loadDepartmentDefaultsLookup,
  type ProductDepartmentKey,
} from '@/lib/domains/inventory/lots';
import {
  activeReceivingDepartmentCodes,
  receivingDepartmentRequiredMessage,
  resolveReceivingDepartmentCode,
} from '@/lib/domains/inventory/receivingDepartment';
import {
  normalizePullSensitivityDays,
  parseProductPullOverride,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import {
  effectiveLotDaysRemaining,
  normalizeRotationMode,
  type RotationMode,
} from '@/lib/domains/inventory/rotationMode';
import type { OrderBreakdown } from '@/lib/domains/inventory/orderSuggestion';
import { matchProduct, selectPurchaseProductByName } from '@/lib/domains/inventory/productMatching';
import { formatShelfLifeDisplay } from '@/lib/domains/inventory/shelfLifeRemaining';
import { getCatalogProductNames } from '@/lib/domains/inventory/catalogProductIndex';
import { sellableUnitsPerCase } from '@/lib/domains/receiving/yieldPricing';
import {
  applySupplierMatchCreatesIfAbsent,
  normalizeLineNameKey,
  printedMatchValue,
  type SupplierMatchWrite,
} from '@/lib/domains/receiving/supplierProductMatch';
import { matchSupplierByName } from '@/lib/domains/suppliers/supplierInvoiceMatch';
import { listSuppliers } from '@/lib/domains/suppliers/suppliers';
import { sanitizePlainText } from '@/lib/security/sanitize';
import { planShelfAdjustment } from '@/lib/domains/inventory/shelfStockMath';
import { rescaleOnHandForPackChange } from '@/lib/domains/inventory/packSizeRescale';
import { computePhysicalCountOverride } from '@/lib/domains/inventory/stockOverrideDelta';

export const PAR_CASES = DEFAULT_PAR_CASES;

/** Lot alignment + FIFO can exceed Prisma's default 5s interactive tx timeout on remote DBs. */
const LEDGER_WRITE_TX = { maxWait: 15_000, timeout: 30_000 } as const;

/** Immutable yield row on ledger posts (never re-read for on-hand; display uses current product pack). */
export type ProductYieldSnapshot = {
  snapshotPackSize: number;
  snapshotPackUnit: string;
  snapshotYieldMultiplier: number;
  snapshotSplitFactor: number;
  snapshotSellablePerCase: number;
};

function caseDecimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(Number(value.toFixed(6)));
}

export function productYieldSnapshot(input: {
  receivePackSize: number;
  splitFactor: number;
  packUnit?: string;
}): ProductYieldSnapshot {
  const snapshotPackSize = positiveOrOne(input.receivePackSize);
  const snapshotSplitFactor = positiveOrOne(input.splitFactor);
  const snapshotSellablePerCase = sellableUnitsPerCase(snapshotPackSize, snapshotSplitFactor);
  const snapshotYieldMultiplier =
    snapshotPackSize > 0
      ? Number((snapshotSellablePerCase / snapshotPackSize).toFixed(6))
      : 1;
  return {
    snapshotPackSize,
    snapshotPackUnit: input.packUnit?.trim() || 'units',
    snapshotYieldMultiplier,
    snapshotSplitFactor,
    snapshotSellablePerCase,
  };
}

export function snapshotPrismaFields(snapshot: ProductYieldSnapshot) {
  return {
    snapshotPackSize: caseDecimal(snapshot.snapshotPackSize),
    snapshotPackUnit: snapshot.snapshotPackUnit,
    snapshotYieldMultiplier: caseDecimal(snapshot.snapshotYieldMultiplier),
    snapshotSplitFactor: caseDecimal(snapshot.snapshotSplitFactor),
    snapshotSellablePerCase: caseDecimal(snapshot.snapshotSellablePerCase),
  };
}

export function ledgerQtyCasesFields(qtyCases: number, snapshot: ProductYieldSnapshot) {
  return {
    qtyCases: caseDecimal(qtyCases),
    ...snapshotPrismaFields(snapshot),
  };
}

/** Outbound / shrink: convert signed sellable qty to signed case delta at post time. */
export function signedCaseDeltaFromSellableQty(
  signedSellableQty: number,
  pack: ProductPackFields,
  packUnit?: string
): { qtyCases: number; snapshot: ProductYieldSnapshot } {
  const snapshot = productYieldSnapshot({
    receivePackSize: pack.receivePackSize,
    splitFactor: pack.splitFactor,
    packUnit,
  });
  const perCase = snapshot.snapshotSellablePerCase;
  const qtyCases =
    perCase > 0 ? Number((signedSellableQty / perCase).toFixed(6)) : 0;
  return { qtyCases, snapshot };
}

export class ProductBarcodeConflictError extends Error {
  readonly statusCode = 409;

  constructor() {
    super('That barcode / POS SKU is already assigned to another item.');
    this.name = 'ProductBarcodeConflictError';
  }
}

export interface StockLevel {
  productId: string;
  name: string;
  barcode: string | null;
  supplier: string;
  department: string;
  /** Display category (aligned with department for catalog filters). */
  category: string;
  productType: string;
  origin: string | null;
  unitType: string;
  casePackSize: number;
  /** Invoice/receive pack before yield (defaults to casePackSize when unset). */
  receivePackSize: number;
  splitFactor: number;
  /** Pack × multiplier ÷ split. Omitted on older rows means 1. */
  yieldMultiplier?: number;
  packMeasureUnit?: string | null;
  yieldMeasureUnit?: string | null;
  /** Split-into units per pack unit for a count/weight pair. Null when unused. */
  countWeightFactor?: number | null;
  /** Catalog prep/trim yield for recipes. Floor counts stay AP. */
  yieldPct?: number;
  unitCost: number;
  /** Shopper-facing units on `Retail_Floor`. */
  onHand: number;
  kitchenPrepQty: number;
  /** Produced / BOM finished stock in the dedicated Production bucket (`Deli_Grab_N_Go`). */
  productionQty?: number;
  /** Back-room stock in `Main_Storage` (catalog total breakdown only; `onHand` stays floor). */
  storageQty?: number;
  /** True when this catalog item is an in-house manufactured recipe output SKU. */
  isManufactured?: boolean;
  parUnits: number;
  onHandCases: number;
  parCases: number;
  orderCases: number;
  orderCost: number;
  low: boolean;
  receiveCaseCost: number | null;
  /** Previous vendor receipt case cost when it differs from the current CASE COST. */
  previousCaseCost?: number | null;
  /** Optional per-SKU minimum on hand in sellable units. Null falls back to parCases. */
  minOnHandUnits?: number | null;
  /** Per-SKU override (2–4). Null = store default. */
  pullSensitivityDays: number | null;
  /** Lot consumption order and pull-day basis for this SKU. */
  rotationMode: RotationMode;
  /** Resolved pull window for alerts and floor rescue (2–4). */
  pullDays: number;
  caseRetailPrice: number | null;
  retailPrice: number | null;
  regularRetailPrice: number | null;
  /** Catalog target gross margin (0–1). Optional when a loader omits it. */
  targetMargin?: number | null;
  isMarkdown: boolean;
  markdownPct?: number | null;
  daysRemaining: number;
  shelfLifeLabel: string;
  shelfLifeMuted: boolean;
  shelfInPullWindow: boolean;
  shelfLifeDays: number;
  /**
   * Latest ledger expiration. Null when no transaction stored one.
   * Short-dated alerts use this. `daysRemaining` still falls back to shelf life.
   */
  expirationDate?: Date | string | null;
  earliestOpenLotExpiration?: Date | string | null;
  shelfLifeSetAt?: string | null;
  rotationModeSetAt?: string | null;
  departmentName?: string | null;
  departmentDefaultRotationMode?: RotationMode | null;
  departmentDefaultShelfLifeDays?: number | null;
  departmentDefaultPullDays?: number | null;
  pluCode?: string | null;
  /** Read-only: units sold in the POS lookback window (Sale + POS_Sale). */
  posSoldInWindow?: number;
  posSalesDays?: number;
  /** Velocity-based buy suggestion copy for the orders UI. */
  forecastRationale?: string;
  forecastDailyVelocity?: number;
  /** Consumption-based par hint (does not auto-write catalog). */
  suggestedParCases?: number;
  /** True when forecast raised order qty or flagged low ahead of static par. */
  forecastDriven?: boolean;
  /**
   * At least one InventoryTransaction exists for this SKU.
   * Computed in the stock aggregate (`COUNT(t.id) > 0`), not a per-SKU query.
   */
  hasStockHistory?: boolean;
  /**
   * Latest Receive on the inventory ledger for this SKU.
   * Purchase-order marks stay on the line only while they are newer than this.
   */
  lastReceiptAt?: string | null;
  /** Expired retail-floor lot qty capped per store (does not reduce other stores' usable stock). */
  expiredFloorQty?: number;
  /** Physical floor on-hand minus capped expired floor qty (par / orders). */
  usableOnHand?: number;
  usableStorageQty?: number;
  expiredStorageQty?: number;
  usableTotalStock?: number;
  expiredExcluded?: number;
  incomingPoCases?: number;
  hasUnparsedOpenPo?: boolean;
  suggestedCases?: number;
  orderBreakdown?: OrderBreakdown;
  /** Per-department retail floor slices (sum reconciled to onHand). */
  floorDepartmentBreakdown?: Array<{ department: string; qty: number }>;
  /** When a row is expanded for a specific floor department slice. */
  floorDepartmentKey?: string;
}

export interface PostedReceipt {
  posted: true;
  productId: string;
  productName: string;
  unitsAdded: number;
  onHand: number;
  transactionId: string;
  idempotent?: boolean;
  reason?: string;
}

export interface SkippedReceipt {
  posted: false;
  reason: string;
  conflict?: false;
}

export interface ConflictReceipt {
  posted: false;
  conflict: true;
  reason: string;
}

export { matchProduct };

export type PurchaseProductNameCatalog = { id: string; name: string }[];

/** Match by name or insert a purchasable SKU (invoice receive, OCR commit). */
export async function findOrCreatePurchaseProduct(
  input: {
    itemName: string;
    productId?: string;
    department?: string;
    supplier?: string | null;
    casePackSize?: number;
    receivePackSize?: number;
    splitFactor?: number;
    yieldMultiplier?: number | null;
    unitCost?: number;
    retailUnit?: string;
    packMeasureUnit?: string | null;
    retailPrice?: number;
    shelfLifeDays?: number;
    catalogCreateNew?: boolean;
  },
  db?: LotTx,
  /** When provided, reused across batch lines (avoids repeated catalog scans). */
  nameCatalog?: PurchaseProductNameCatalog
): Promise<{ id: string; name: string; created: boolean } | null> {
  const client = db ?? prisma;
  const name = input.itemName.trim();
  if (!name) throw new Error('Item name is required to add a catalog product.');

  const productId = input.productId?.trim();
  if (productId) {
    const existing = await client.product.findFirst({
      where: { id: productId, isManufactured: false },
      select: { id: true, name: true },
    });
    if (existing) {
      await client.product.update({
        where: { id: existing.id },
        data: { catalogActive: true },
      });
      return { id: existing.id, name: existing.name, created: false };
    }
  }

  if (input.catalogCreateNew !== true) {
    const products =
      nameCatalog ??
      (await client.product.findMany({
        where: { isManufactured: false },
        select: { id: true, name: true },
      }));
    // Same normalized name in this store, including a product created earlier on this invoice.
    const match = selectPurchaseProductByName(name, products);
    if (match) {
      await client.product.update({
        where: { id: match.id },
        data: { catalogActive: true },
      });
      return { id: match.id, name: match.name, created: false };
    }
  }

  const packFields = normalizeProductPackFields({
    receivePackSize: coalesceReceivePack(input.receivePackSize, input.casePackSize),
    splitFactor: input.splitFactor,
    casePackSize: input.casePackSize,
    multiplier: input.yieldMultiplier,
  });
  const unitCost = input.unitCost && input.unitCost > 0 ? Number(input.unitCost.toFixed(4)) : null;
  const storeDefaultPar = await loadStoreStockDefaults().then((d) => d.defaultParCases);
  if (!input.department?.trim()) return null;
  const refs = await loadDepartmentWriteRefs(client);
  const plan = planDepartmentWrite(input.department, refs);
  const packMeasureUnit = input.packMeasureUnit?.trim() || null;
  const catalogUnits = packMeasureUnit
    ? await client.catalogUnit.findMany({
        where: { archived: false },
        select: {
          id: true,
          name: true,
          abbreviation: true,
          dimension: true,
          factorToBase: true,
          archived: true,
        },
      })
    : [];
  const resolvedPack =
    packMeasureUnit && catalogUnits.length > 0
      ? resolveStoredCatalogUnit(
          packMeasureUnit,
          catalogUnits.map((row) => ({
            id: row.id,
            name: row.name,
            abbreviation: row.abbreviation,
            dimension: row.dimension,
            factorToBase: Number(row.factorToBase),
            archived: row.archived,
          }))
        )
      : null;
  const shelfLifeDays =
    typeof input.shelfLifeDays === 'number' &&
    Number.isInteger(input.shelfLifeDays) &&
    input.shelfLifeDays >= 1 &&
    input.shelfLifeDays <= 365
      ? input.shelfLifeDays
      : 7;
  const retailPrice =
    typeof input.retailPrice === 'number' && Number.isFinite(input.retailPrice) && input.retailPrice > 0
      ? input.retailPrice
      : undefined;
  const created = await client.product.create({
    data: {
      name,
      department: plan.department,
      departmentId: plan.departmentId,
      unitType: unitTypeFor(input.retailUnit ?? 'units'),
      casePackSize: packFields.casePackSize,
      receivePackSize: packFields.receivePackSize,
      splitFactor: packFields.splitFactor,
      standardCost: unitCost,
      supplier: input.supplier?.trim() || null,
      shelfLifeDays,
      ...(typeof input.shelfLifeDays === 'number' &&
      Number.isInteger(input.shelfLifeDays) &&
      input.shelfLifeDays >= 1 &&
      input.shelfLifeDays <= 365
        ? { shelfLifeSetAt: new Date() }
        : {}),
      ...(retailPrice !== undefined ? { retailPrice } : {}),
      ...(packMeasureUnit ? { packMeasureUnit, yieldMeasureUnit: packMeasureUnit } : {}),
      ...(resolvedPack ? { packUnitId: resolvedPack.id, yieldUnitId: resolvedPack.id } : {}),
      parCases: storeDefaultPar,
      isManufactured: false,
    },
    select: { id: true, name: true },
  });
  if (nameCatalog) {
    nameCatalog.push({ id: created.id, name: created.name });
  }
  return { id: created.id, name: created.name, created: true };
}

function positiveOrOne(value: number | null | undefined): number {
  return value != null && value > 0 ? value : 1;
}

/** Prefer explicit receive pack; else sellable-only legacy `casePackSize`. */
function coalesceReceivePack(
  receivePackSize: number | undefined,
  casePackSize: number | undefined
): number | null | undefined {
  if (receivePackSize != null && receivePackSize > 0) return receivePackSize;
  if (casePackSize != null && casePackSize > 0) return casePackSize;
  return undefined;
}

export type ProductPackFields = {
  receivePackSize: number;
  splitFactor: number;
  /** Sellable units per case (ledger, POS, par math). */
  casePackSize: number;
};

/**
 * Read path: use persisted receive pack + split when present; otherwise treat
 * `casePackSize` as both receive pack and sellable (splitFactor = 1).
 * Sellable = receive pack × multiplier ÷ split. Falls back to stored
 * `casePackSize` if that formula yields zero.
 */
export function normalizeProductPackFields(input: {
  receivePackSize?: number | null;
  splitFactor?: number | null;
  casePackSize?: number | null;
  multiplier?: number | null;
}): ProductPackFields {
  const storedSellable = positiveOrOne(input.casePackSize);
  const hasReceive = input.receivePackSize != null && input.receivePackSize > 0;
  const receivePackSize = hasReceive ? positiveOrOne(input.receivePackSize) : storedSellable;
  const splitFactor = hasReceive ? positiveOrOne(input.splitFactor) : 1;
  const multiplier = input.multiplier ?? 1;
  const sellable = sellableUnitsPerCase(receivePackSize, splitFactor, multiplier);
  return {
    receivePackSize,
    splitFactor,
    casePackSize: sellable > 0 ? sellable : storedSellable,
  };
}

/** Case pack for a receive that must keep the catalog yield multiplier. */
export function packFieldsPreservingMultiplier(input: {
  packSize: number;
  splitFactor: number;
  storedMultiplier?: number | null;
}): ProductPackFields {
  const raw = input.storedMultiplier == null ? 1 : Number(input.storedMultiplier);
  const multiplier = Number.isFinite(raw) && raw > 0 ? roundYieldMultiplier(raw) : 1;
  return productPackWriteData(input.packSize, input.splitFactor, multiplier);
}

/** Write path: all three Product columns stay in sync (receive, split, sellable). */
export function productPackWriteData(
  packSize: number,
  splitFactor: number,
  multiplier = 1
): ProductPackFields {
  if (!(packSize > 0) || !(splitFactor > 0)) {
    throw new Error('Pack size and split factor must be greater than 0.');
  }
  if (!Number.isFinite(multiplier) || !(multiplier > 0)) {
    throw new Error('Multiplier must be a finite number greater than 0.');
  }
  const unitsPerCase = sellableUnitsPerCase(packSize, splitFactor, multiplier);
  if (!(unitsPerCase > 0)) {
    throw new Error('Pack size and split factor did not produce sellable units.');
  }
  return {
    receivePackSize: packSize,
    splitFactor,
    casePackSize: unitsPerCase,
  };
}

export {
  planShelfAdjustment,
  shopperShelfCases,
  shopperShelfUnits,
} from '@/lib/domains/inventory/shelfStockMath';

export function buildStockLevel(input: {
  productId: string;
  name: string;
  barcode?: string | null;
  supplier: string | null;
  department?: string | null;
  origin?: string | null;
  unitType: string;
  casePackSize: number | null;
  receivePackSize?: number | null;
  splitFactor?: number | null;
  yieldMultiplier?: number | null;
  packMeasureUnit?: string | null;
  yieldMeasureUnit?: string | null;
  countWeightFactor?: number | null;
  yieldPct?: number | null;
  unitCost: number | null;
  onHand: number;
  expiredFloorQty?: number;
  usableOnHand?: number;
  /** Ignored for display; cases are derived from unit on-hand ÷ pack size. */
  onHandCases?: number | null;
  kitchenPrepQty?: number;
  productionQty?: number;
  storageQty?: number;
  isManufactured?: boolean;
  parCases?: number | null;
  minOnHandUnits?: number | null;
  receiveCaseCost?: number | null;
  caseRetailPrice?: number | null;
  retailPrice?: number | null;
  regularRetailPrice?: number | null;
  daysRemaining?: number | null;
  shelfLifeLabel?: string;
  shelfLifeMuted?: boolean;
  shelfInPullWindow?: boolean;
  shelfLifeDaysValue?: number;
  pullSensitivityDays?: number | null;
  pullDays?: number;
  rotationMode?: RotationMode;
}): StockLevel {
  const department = input.department?.trim() || 'PRODUCE';
  const packFields = normalizeProductPackFields({
    receivePackSize: input.receivePackSize,
    splitFactor: input.splitFactor,
    casePackSize: input.casePackSize,
    multiplier: input.yieldMultiplier,
  });
  const { casePackSize, receivePackSize, splitFactor } = packFields;
  const unitCost = input.unitCost && input.unitCost > 0 ? input.unitCost : 0;
  const kitchenPrepQty = Number((input.kitchenPrepQty ?? 0).toFixed(2));
  const productionQty = Number((input.productionQty ?? 0).toFixed(2));
  const storageQty =
    input.storageQty != null ? Number(Number(input.storageQty).toFixed(2)) : undefined;
  const isManufactured = input.isManufactured === true;
  const unitFloorOnHand = Number(input.onHand) || 0;
  const onHand = Number(unitFloorOnHand.toFixed(2));
  const expiredFloorQty = Number(input.expiredFloorQty ?? 0);
  const usableOnHand =
    input.usableOnHand != null
      ? Number(input.usableOnHand)
      : onHand > 0
        ? Math.max(0, Number((onHand - expiredFloorQty).toFixed(2)))
        : onHand;
  const onHandCases = Number((unitFloorOnHand / casePackSize).toFixed(4));
  const parRated = stockFromPar({
    onHand: usableOnHand,
    casePackSize,
    unitCost,
    parCases: input.parCases ?? DEFAULT_PAR_CASES,
    minOnHandUnits: input.minOnHandUnits,
  });
  const rated = isManufactured
    ? {
        ...parRated,
        low: false,
        orderCases: 0,
        orderCost: 0,
      }
    : parRated;

  const retailPrice =
    input.retailPrice !== null && input.retailPrice !== undefined && input.retailPrice > 0
      ? input.retailPrice
      : null;
  const regularRetailPrice =
    input.regularRetailPrice !== null &&
    input.regularRetailPrice !== undefined &&
    input.regularRetailPrice > 0
      ? input.regularRetailPrice
      : null;
  const isMarkdown =
    regularRetailPrice !== null &&
    retailPrice !== null &&
    retailPrice < regularRetailPrice * 0.99;

  const markdownPct =
    isMarkdown && regularRetailPrice && retailPrice
      ? Math.max(1, Math.min(99, Math.round(((regularRetailPrice - retailPrice) / regularRetailPrice) * 100)))
      : null;

  const base = {
    productId: input.productId,
    name: input.name,
    barcode: input.barcode?.trim() || null,
    supplier: input.supplier?.trim() || 'Unassigned supplier',
    department,
    productType: input.unitType,
    origin: input.origin?.trim() || null,
    unitType: input.unitType,
    casePackSize,
    receivePackSize,
    splitFactor,
    yieldMultiplier:
      input.yieldMultiplier != null && Number(input.yieldMultiplier) > 0
        ? Number(input.yieldMultiplier)
        : 1,
    packMeasureUnit: input.packMeasureUnit ?? null,
    yieldMeasureUnit: input.yieldMeasureUnit ?? null,
    countWeightFactor:
      input.countWeightFactor != null &&
      Number.isFinite(Number(input.countWeightFactor)) &&
      Number(input.countWeightFactor) > 0
        ? Number(input.countWeightFactor)
        : null,
    yieldPct:
      input.yieldPct != null && Number.isFinite(input.yieldPct) && input.yieldPct > 0
        ? input.yieldPct
        : 100,
    unitCost,
    kitchenPrepQty,
    productionQty,
    ...(storageQty !== undefined ? { storageQty } : {}),
    isManufactured,
    onHand,
    receiveCaseCost:
      input.receiveCaseCost !== null &&
      input.receiveCaseCost !== undefined &&
      input.receiveCaseCost > 0
        ? input.receiveCaseCost
        : null,
    caseRetailPrice:
      input.caseRetailPrice !== null &&
      input.caseRetailPrice !== undefined &&
      input.caseRetailPrice > 0
        ? input.caseRetailPrice
        : null,
    retailPrice,
    regularRetailPrice,
    isMarkdown,
    markdownPct,
    daysRemaining: Number.isFinite(input.daysRemaining) ? Number(input.daysRemaining) : 7,
    shelfLifeLabel: input.shelfLifeLabel ?? `${Number.isFinite(input.daysRemaining) ? input.daysRemaining : 7}d`,
    shelfLifeMuted: input.shelfLifeMuted ?? false,
    shelfInPullWindow: input.shelfInPullWindow ?? false,
    shelfLifeDays: input.shelfLifeDaysValue ?? 7,
    pullSensitivityDays: parseProductPullOverride(input.pullSensitivityDays),
    rotationMode: normalizeRotationMode(input.rotationMode),
    pullDays: normalizePullSensitivityDays(input.pullDays ?? 3),
    minOnHandUnits:
      input.minOnHandUnits != null && Number.isFinite(input.minOnHandUnits)
        ? input.minOnHandUnits
        : null,
  };
  return {
    ...base,
    ...rated,
    onHandCases,
    onHand,
    expiredFloorQty,
    usableOnHand,
    category: departmentLabel(department),
  };
}

export interface StockOverrideAudit {
  timestamp: string;
  staffId: string;
  staffName: string | null;
  notes: string | null;
}

export async function getLastStockOverrideAudit(productId: string): Promise<StockOverrideAudit | null> {
  const scope = await getOperationalStoreForRequest();
  const storeFilter = operationalStoreWhere(scope.multiStore ? scope : undefined);
  const row = await prisma.inventoryTransaction.findFirst({
    where: {
      AND: [
        { productId, notes: { contains: 'Admin stock override' } },
        ...(storeFilter ? [storeFilter] : []),
      ],
    },
    orderBy: { timestamp: 'desc' },
    select: { timestamp: true, staffId: true, notes: true },
  });
  if (!row) return null;
  const user = await prisma.user.findUnique({
    where: { id: row.staffId },
    select: { name: true },
  });
  return {
    timestamp: row.timestamp.toISOString(),
    staffId: row.staffId,
    staffName: user?.name ?? null,
    notes: row.notes,
  };
}

export function planRenameAliasWrite(input: {
  previousName: string;
  newName: string;
  productId: string;
  supplierId: string | null | undefined;
}): SupplierMatchWrite[] {
  const supplierId = input.supplierId?.trim() ?? '';
  if (!supplierId) return [];
  const previousKey = normalizeLineNameKey(input.previousName);
  const newKey = normalizeLineNameKey(input.newName);
  if (!previousKey || !newKey || previousKey === newKey) return [];
  const printedValue = printedMatchValue(input.previousName);
  if (!printedValue) return [];
  return [
    {
      action: 'upsert',
      matchType: 'name',
      matchKey: previousKey,
      printedValue,
      productId: input.productId,
    },
  ];
}

async function resolveSupplierIdByName(supplierName: string | null | undefined): Promise<string | null> {
  const printed = supplierName?.trim();
  if (!printed) return null;
  const suppliers = await listSuppliers();
  const match = matchSupplierByName(printed, suppliers);
  return match.status === 'matched' ? match.supplier.id : null;
}

export async function updateProductCatalogMeta(input: {
  productId: string;
  name?: string;
  department?: string;
  supplier?: string;
  origin?: string | null;
  pullSensitivityDays?: number | null;
  rotationMode?: RotationMode;
  clearRotationOverride?: boolean;
  actorId?: string;
}): Promise<StockLevel> {
  const data: {
    name?: string;
    department?: Department;
    departmentId?: string | null;
    supplier?: string;
    origin?: string | null;
    pullSensitivityDays?: number | null;
    rotationMode?: RotationMode;
    rotationModeSetAt?: Date | null;
  } = {};
  if (input.name !== undefined) {
    const nextName = sanitizePlainText(input.name, 160);
    if (!nextName) throw new Error('Item name is required.');
    data.name = nextName;
  }
  if (input.department) {
    const refs = await loadDepartmentWriteRefs(prisma);
    const plan = planDepartmentWrite(input.department, refs);
    data.department = plan.department;
    data.departmentId = plan.departmentId;
  }
  if (input.supplier !== undefined) {
    const next = input.supplier.trim();
    if (!next) throw new Error('Supplier is required.');
    data.supplier = next;
  }
  if (input.origin !== undefined) {
    data.origin = input.origin?.trim() || null;
  }
  if (input.pullSensitivityDays !== undefined) {
    data.pullSensitivityDays =
      input.pullSensitivityDays === null
        ? null
        : parseProductPullOverride(input.pullSensitivityDays);
  }
  if (input.clearRotationOverride) {
    data.rotationModeSetAt = null;
  }
  if (input.rotationMode !== undefined) {
    data.rotationMode = normalizeRotationMode(input.rotationMode);
    if (!input.clearRotationOverride) {
      data.rotationModeSetAt = new Date();
    }
  }

  await prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({
      where: { id: input.productId },
      select: { name: true, supplier: true },
    });
    if (!existing) throw new Error('Product not found.');

    await tx.product.update({
      where: { id: input.productId },
      data,
    });

    if (input.name !== undefined && input.actorId?.trim()) {
      const newName = data.name ?? existing.name;
      const supplierLabel =
        input.supplier !== undefined ? input.supplier.trim() : existing.supplier?.trim() ?? '';
      const supplierId = await resolveSupplierIdByName(supplierLabel);
      const writes = planRenameAliasWrite({
        previousName: existing.name,
        newName,
        productId: input.productId,
        supplierId,
      });
      if (writes.length > 0 && supplierId) {
        await applySupplierMatchCreatesIfAbsent(tx, supplierId, input.actorId, writes);
      }
    }
  });

  invalidateInventoryCaches();
  return readStockLevel(input.productId);
}

function compareStockLevels(a: StockLevel, b: StockLevel): number {
  return (
    Number(b.low) - Number(a.low) ||
    a.supplier.localeCompare(b.supplier) ||
    a.name.localeCompare(b.name)
  );
}

function daysUntil(
  expiration: Date | string | null,
  shelfLifeDays: number,
  now: Date = new Date()
): number {
  const fallback = shelfLifeDays > 0 ? shelfLifeDays : 7;
  if (!expiration) return fallback;
  const time = expiration instanceof Date ? expiration.getTime() : new Date(expiration).getTime();
  if (!Number.isFinite(time)) return fallback;
  return Math.ceil((time - now.getTime()) / 86_400_000);
}

function parseStockRowDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export type StockDaysRemainingRowInput = Pick<
  StockLevelRow,
  | 'expirationDate'
  | 'shelfLifeDays'
  | 'lastReceiptAt'
  | 'oldestOpenLotReceivedAt'
  | 'rotationMode'
>;

/** Pure catalog-row pull days; used by stock aggregates and unit tests. */
export function stockDaysRemainingFromCatalogRow(
  row: StockDaysRemainingRowInput,
  now: Date = new Date()
): number {
  const shelfLifeDays = row.shelfLifeDays ?? 7;
  const mode = normalizeRotationMode(row.rotationMode);
  const expirationDate = parseStockRowDate(row.expirationDate);

  if (mode === 'EXPIRATION_DATE') {
    const receivedAt = parseStockRowDate(row.lastReceiptAt) ?? new Date(0);
    return effectiveLotDaysRemaining({
      receivedAt,
      expirationDate,
      shelfLifeDays,
      mode,
      now,
    });
  }

  const receivedAt =
    parseStockRowDate(row.oldestOpenLotReceivedAt) ?? parseStockRowDate(row.lastReceiptAt);
  if (!receivedAt) {
    return daysUntil(expirationDate, shelfLifeDays, now);
  }
  return effectiveLotDaysRemaining({
    receivedAt,
    expirationDate,
    shelfLifeDays,
    mode,
    now,
  });
}

function stockDaysRemainingFromRow(row: StockDaysRemainingRowInput): number {
  return stockDaysRemainingFromCatalogRow(row);
}

const STOCK_CACHE_MS = 60_000;
const stockCache = new Map<string, { at: number; gen: number; value: Promise<StockLevel[]> }>();

interface StockLevelRow {
  productId: string;
  name: string;
  barcode: string | null;
  supplier: string | null;
  department: string;
  departmentId?: string | null;
  departmentRefName?: string;
  origin: string | null;
  unitType: string;
  casePackSize: number | null;
  receivePackSize: number | null;
  splitFactor: number | null;
  yieldMultiplier: number | null;
  packMeasureUnit: string | null;
  yieldMeasureUnit: string | null;
  countWeightFactor: number | null;
  yieldPct: number | null;
  standardCost: number | null;
  receiveCaseCost: number | null;
  parCases: number | null;
  minOnHandUnits?: number | null;
  caseRetailPrice: number | null;
  retailPrice: number | null;
  regularRetailPrice: number | null;
  targetMargin?: number | null;
  shelfLifeDays: number | null;
  pullSensitivityDays: number | null;
  rotationMode: string | null;
  expirationDate: Date | null;
  onHand: number;
  onHandCases: number;
  kitchenPrepQty: number;
  productionQty: number;
  storageQty: number;
  isManufactured: boolean;
  hasStockHistory: boolean;
  posSoldInWindow?: number | null;
  lastReceiptAt: Date | null;
  oldestOpenLotReceivedAt?: Date | null;
  earliestOpenLotExpiration?: Date | null;
  shelfLifeSetAt?: Date | null;
  rotationModeSetAt?: Date | null;
  pluCode?: string | null;
  expiredFloorQty?: number;
}

function stockLevelFromRow(
  row: StockLevelRow,
  storePullDefault: PullSensitivityDays,
  storeDefaultParCases: number,
  departmentDefaults?: DepartmentShelfLifeDefaults | null
): StockLevel {
  const effective = resolveEffectiveShelfLifeSettings({
    product: {
      rotationMode: row.rotationMode,
      rotationModeSetAt: row.rotationModeSetAt,
      shelfLifeDays: row.shelfLifeDays,
      shelfLifeSetAt: row.shelfLifeSetAt,
      pullSensitivityDays: row.pullSensitivityDays,
    },
    department: departmentDefaults,
    storePullDays: storePullDefault,
  });
  const pullOverride = parseProductPullOverride(row.pullSensitivityDays);
  const pullDays = effective.pullDays;
  const onHand = Number(row.onHand) || 0;
  const expiredFloorQty = Number(row.expiredFloorQty ?? 0);
  const usableOnHand =
    onHand > 0 ? Math.max(0, Number((onHand - expiredFloorQty).toFixed(2))) : onHand;
  const shelfDisplay = formatShelfLifeDisplay({
    row: {
      rotationMode: row.rotationMode,
      shelfLifeDays: row.shelfLifeDays,
      shelfLifeSetAt: row.shelfLifeSetAt,
      oldestOpenLotReceivedAt: row.oldestOpenLotReceivedAt,
      earliestOpenLotExpiration: row.earliestOpenLotExpiration,
      onHand,
      hasOpenLots: Boolean(row.oldestOpenLotReceivedAt) && onHand > 0,
    },
    pullDays,
    effective,
  });
  const daysRemaining =
    shelfDisplay.daysLeft !== null && Number.isFinite(shelfDisplay.daysLeft)
      ? shelfDisplay.daysLeft
      : stockDaysRemainingFromRow(row);
  return {
    ...buildStockLevel({
      productId: row.productId,
      name: row.name,
      barcode: row.barcode,
      supplier: row.supplier,
      department: row.department,
      origin: row.origin,
      unitType: row.unitType,
      casePackSize: row.casePackSize,
      receivePackSize: row.receivePackSize,
      splitFactor: row.splitFactor,
      yieldMultiplier: row.yieldMultiplier,
      packMeasureUnit: row.packMeasureUnit,
      yieldMeasureUnit: row.yieldMeasureUnit,
      countWeightFactor: row.countWeightFactor,
      yieldPct: row.yieldPct ?? 100,
      unitCost: row.standardCost,
      onHand,
      expiredFloorQty,
      usableOnHand,
      onHandCases: Number(row.onHandCases) || 0,
      kitchenPrepQty: Number(row.kitchenPrepQty) || 0,
      productionQty: Number(row.productionQty) || 0,
      storageQty: Number(row.storageQty) || 0,
      isManufactured: row.isManufactured === true,
      parCases: resolveParCases(row.parCases, storeDefaultParCases),
      minOnHandUnits: row.minOnHandUnits ?? null,
      receiveCaseCost: row.receiveCaseCost,
      caseRetailPrice: row.caseRetailPrice,
      retailPrice: row.retailPrice,
      regularRetailPrice: row.regularRetailPrice,
      daysRemaining,
      rotationMode: effective.rotationMode,
    }),
    expirationDate: row.expirationDate ?? null,
    earliestOpenLotExpiration: row.earliestOpenLotExpiration
      ? new Date(row.earliestOpenLotExpiration).toISOString()
      : null,
    shelfLifeSetAt: row.shelfLifeSetAt ? new Date(row.shelfLifeSetAt).toISOString() : null,
    rotationModeSetAt: row.rotationModeSetAt ? new Date(row.rotationModeSetAt).toISOString() : null,
    departmentName: departmentDefaults
      ? (row.departmentRefName ?? departmentLabel(row.department))
      : null,
    departmentDefaultRotationMode: departmentDefaults?.defaultRotationMode ?? null,
    departmentDefaultShelfLifeDays: departmentDefaults?.defaultShelfLifeDays ?? null,
    departmentDefaultPullDays: departmentDefaults?.defaultPullDays ?? null,
    pluCode: row.pluCode ?? null,
    shelfLifeLabel: shelfDisplay.text,
    shelfLifeMuted: shelfDisplay.muted,
    shelfInPullWindow: shelfDisplay.inPullWindow,
    shelfLifeDays: effective.shelfLifeDays ?? row.shelfLifeDays ?? 7,
    pullSensitivityDays: pullOverride,
    rotationMode: effective.rotationMode,
    pullDays,
    hasStockHistory: row.hasStockHistory === true,
    lastReceiptAt: row.lastReceiptAt ? new Date(row.lastReceiptAt).toISOString() : null,
    targetMargin: row.targetMargin ?? null,
  };
}

async function loadStoreStockDefaults(): Promise<{
  pullDays: PullSensitivityDays;
  defaultParCases: number;
}> {
  const setting = await findLatestStoreSetting();
  return {
    pullDays: normalizePullSensitivityDays(setting?.pullSensitivityDays),
    defaultParCases: normalizeParCases(setting?.defaultParCases ?? DEFAULT_PAR_CASES),
  };
}

function posSoldSubselect(posSalesFrom: Date) {
  return Prisma.sql`COALESCE((
    SELECT SUM(ABS(s."Qty_Change"))::float8
    FROM "Inventory_Transactions" s
    WHERE s."Product_ID" = p.id
      AND s."Transaction_Type" IN ('Sale'::"TransactionType", 'POS_Sale'::"TransactionType")
      AND s."timestamp" >= ${posSalesFrom}
  ), 0)`;
}

function departmentSelectSql(tableReady: boolean): Prisma.Sql {
  if (tableReady) {
    return Prisma.sql`p.department::text AS department, p.department_id AS "departmentId"`;
  }
  return Prisma.sql`p.department::text AS department, NULL::text AS "departmentId"`;
}

const MIN_ON_HAND_MISS_TTL_MS = 5_000;
let minOnHandColumnCache: { at: number; ready: boolean } | null = null;

function asSqlBool(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/** True once `products.min_on_hand_units` exists. Rechecks after a miss so a later migration is picked up. */
async function minOnHandColumnReady(): Promise<boolean> {
  const now = Date.now();
  if (minOnHandColumnCache?.ready) return true;
  if (
    minOnHandColumnCache &&
    !minOnHandColumnCache.ready &&
    now - minOnHandColumnCache.at < MIN_ON_HAND_MISS_TTL_MS
  ) {
    return false;
  }
  try {
    const rows = await prisma.$queryRaw<Array<{ ready: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'products'
          AND column_name = 'min_on_hand_units'
      ) AS ready
    `;
    const ready = asSqlBool(rows[0]?.ready);
    minOnHandColumnCache = { at: now, ready };
    return ready;
  } catch {
    minOnHandColumnCache = { at: now, ready: false };
    return false;
  }
}

function minOnHandSelectSql(columnReady: boolean): Prisma.Sql {
  if (columnReady) {
    return Prisma.sql`p."min_on_hand_units"::float8 AS "minOnHandUnits"`;
  }
  return Prisma.sql`NULL::float8 AS "minOnHandUnits"`;
}

function oldestOpenLotReceivedAtSubselect(): Prisma.Sql {
  return Prisma.sql`(
    SELECT MIN(l.received_at)
    FROM inventory_lots l
    WHERE l.product_id = p.id
      AND l.qty_remaining > 0
  )`;
}

function earliestOpenLotExpirationSubselect(): Prisma.Sql {
  return Prisma.sql`(
    SELECT MIN(l.expiration_date)
    FROM inventory_lots l
    WHERE l.product_id = p.id
      AND l.qty_remaining > 0
      AND l.expiration_date IS NOT NULL
  )`;
}

function cappedExpiredFloorQtySubselect(): Prisma.Sql {
  return Prisma.sql`(
    SELECT COALESCE(SUM(LEAST(GREATEST(per_store.floor_on_hand, 0), per_store.expired_qty)), 0)::float8
    FROM (
      SELECT
        combined.store_key,
        COALESCE(MAX(combined.expired_qty), 0)::float8 AS expired_qty,
        COALESCE(MAX(combined.floor_on_hand), 0)::float8 AS floor_on_hand
      FROM (
        SELECT
          COALESCE(l.store_id::text, '') AS store_key,
          COALESCE(SUM(l.qty_remaining) FILTER (
            WHERE l.location = 'Retail_Floor'::"InventoryLocation"
              AND l.qty_remaining > 0
              AND l.expiration_date IS NOT NULL
              AND l.expiration_date < NOW()
              AND EXTRACT(YEAR FROM l.expiration_date AT TIME ZONE 'UTC') < 9999
          ), 0)::float8 AS expired_qty,
          0::float8 AS floor_on_hand
        FROM inventory_lots l
        WHERE l.product_id = p.id
        GROUP BY COALESCE(l.store_id::text, '')
        UNION ALL
        SELECT
          COALESCE(t.store_id::text, '') AS store_key,
          0::float8 AS expired_qty,
          COALESCE(SUM(t."Qty_Change") FILTER (
            WHERE (
              (t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0)
              OR (t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0)
            )
          ), 0)::float8 AS floor_on_hand
        FROM "Inventory_Transactions" t
        WHERE t."Product_ID" = p.id
        GROUP BY COALESCE(t.store_id::text, '')
      ) combined
      GROUP BY combined.store_key
    ) per_store
  )`;
}

function stockRowDepartmentKey(
  row: Pick<StockLevelRow, 'departmentId' | 'department'>
): ProductDepartmentKey {
  return {
    departmentId: row.departmentId ?? null,
    department: row.department as Department,
  };
}

async function loadDepartmentDefaultsForStockRows(
  rows: ReadonlyArray<Pick<StockLevelRow, 'departmentId' | 'department'>>
): Promise<{
  byId: Map<string, DepartmentShelfLifeDefaults>;
  byCode: Map<string, DepartmentShelfLifeDefaults>;
}> {
  return loadDepartmentDefaultsLookup(prisma, rows.map(stockRowDepartmentKey));
}

function departmentDefaultsForStockRow(
  row: Pick<StockLevelRow, 'departmentId' | 'department'>,
  lookup: {
    byId: Map<string, DepartmentShelfLifeDefaults>;
    byCode: Map<string, DepartmentShelfLifeDefaults>;
  }
): DepartmentShelfLifeDefaults | null {
  return departmentDefaultsForProduct(stockRowDepartmentKey(row), lookup);
}

export type StockRowShelfLifeInput = Pick<
  StockLevelRow,
  'departmentId' | 'department' | 'rotationMode' | 'rotationModeSetAt' | 'shelfLifeDays' | 'shelfLifeSetAt' | 'pullSensitivityDays'
>;

/** Same department + effective shelf-life resolution path as `stockLevelFromRow`. */
export function resolveEffectiveShelfLifeForStockRow(
  row: StockRowShelfLifeInput,
  storePullDefault: PullSensitivityDays,
  lookup: {
    byId: Map<string, DepartmentShelfLifeDefaults>;
    byCode: Map<string, DepartmentShelfLifeDefaults>;
  }
) {
  const department = departmentDefaultsForStockRow(row, lookup);
  return resolveEffectiveShelfLifeSettings({
    product: {
      rotationMode: row.rotationMode,
      rotationModeSetAt: row.rotationModeSetAt,
      shelfLifeDays: row.shelfLifeDays,
      shelfLifeSetAt: row.shelfLifeSetAt,
      pullSensitivityDays: row.pullSensitivityDays,
    },
    department,
    storePullDays: storePullDefault,
  });
}

function withDepartmentRef(
  row: StockLevelRow,
  state: Awaited<ReturnType<typeof loadDepartmentRefState>>
): StockLevelRow {
  const refsById = new Map(
    (!state.ready ? [] : (state.rows ?? [])).map((ref) => [ref.id, ref])
  );
  const resolved = resolveItemDepartment({
    departmentId: row.departmentId,
    enumCode: row.department,
    refsById,
    unavailable: !state.ready,
  });
  return {
    ...row,
    department: resolved.code,
    departmentRefName: state.ready ? resolved.name : undefined,
  };
}

async function queryStockLevelRows(
  productId?: string,
  posSalesFrom?: Date
): Promise<StockLevelRow[]> {
  const departmentState = await loadDepartmentRefState();
  const departmentColumns = departmentSelectSql(departmentState.ready);
  const minOnHandColumn = minOnHandSelectSql(await minOnHandColumnReady());
  let rows: StockLevelRow[];
  if (productId) {
    rows = await prisma.$queryRaw<StockLevelRow[]>`
      SELECT
        p.id AS "productId",
        p.name,
        p.barcode,
        p.supplier,
        ${departmentColumns},
        p.origin,
        p."unitType"::text AS "unitType",
        p."casePackSize",
        p."receivePackSize",
        p."splitFactor",
        p."yield_multiplier"::float8 AS "yieldMultiplier",
        p."pack_measure_unit" AS "packMeasureUnit",
        p."yield_measure_unit" AS "yieldMeasureUnit",
        p."count_weight_factor"::float8 AS "countWeightFactor",
        p."yieldPct",
        p."standardCost",
        p."receive_case_cost" AS "receiveCaseCost",
        p."parCases",
        ${minOnHandColumn},
        p."case_retail_price" AS "caseRetailPrice",
        p."retailPrice",
        p."regularRetailPrice",
        p."targetMargin"::float8 AS "targetMargin",
        p."shelfLifeDays",
        p.shelf_life_set_at AS "shelfLifeSetAt",
        p.rotation_mode_set_at AS "rotationModeSetAt",
        p.plu_code AS "pluCode",
        p."pull_sensitivity_days" AS "pullSensitivityDays",
        p."rotation_mode"::text AS "rotationMode",
        (
          SELECT t2."expirationDate"
          FROM "Inventory_Transactions" t2
          WHERE t2."Product_ID" = p.id
            AND t2."expirationDate" IS NOT NULL
          ORDER BY t2."timestamp" DESC
          LIMIT 1
        ) AS "expirationDate",
        (
          SELECT MAX(r."timestamp")
          FROM "Inventory_Transactions" r
          WHERE r."Product_ID" = p.id
            AND r."Transaction_Type" = 'Receive'::"TransactionType"
        ) AS "lastReceiptAt",
        ${oldestOpenLotReceivedAtSubselect()} AS "oldestOpenLotReceivedAt",
        ${earliestOpenLotExpirationSubselect()} AS "earliestOpenLotExpiration",
        COALESCE(SUM(
          CASE
            WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
            WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
            ELSE 0
          END
        ), 0)::float8 AS "onHand",
        COALESCE(SUM(
          CASE
            WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) > 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
            WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) < 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
            ELSE 0
          END
        ), 0)::float8 AS "onHandCases",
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
        p."isManufactured" AS "isManufactured",
        (COUNT(t.id) > 0) AS "hasStockHistory",
        ${cappedExpiredFloorQtySubselect()} AS "expiredFloorQty"
      FROM products p
      LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
      WHERE p.id = ${productId}
      GROUP BY p.id
    `;
  } else {
    const posCol = posSalesFrom ? posSoldSubselect(posSalesFrom) : Prisma.sql`NULL::float8`;
    rows = await prisma.$queryRaw<StockLevelRow[]>`
    SELECT
      p.id AS "productId",
      p.name,
      p.barcode,
      p.supplier,
      ${departmentColumns},
      p.origin,
      p."unitType"::text AS "unitType",
      p."casePackSize",
      p."receivePackSize",
      p."splitFactor",
      p."yield_multiplier"::float8 AS "yieldMultiplier",
      p."pack_measure_unit" AS "packMeasureUnit",
      p."yield_measure_unit" AS "yieldMeasureUnit",
      p."count_weight_factor"::float8 AS "countWeightFactor",
      p."yieldPct",
      p."standardCost",
      p."receive_case_cost" AS "receiveCaseCost",
      p."parCases",
      ${minOnHandColumn},
      p."case_retail_price" AS "caseRetailPrice",
      p."retailPrice",
      p."regularRetailPrice",
      p."targetMargin"::float8 AS "targetMargin",
      p."shelfLifeDays",
      p.shelf_life_set_at AS "shelfLifeSetAt",
      p.rotation_mode_set_at AS "rotationModeSetAt",
      p.plu_code AS "pluCode",
      p."pull_sensitivity_days" AS "pullSensitivityDays",
      p."rotation_mode"::text AS "rotationMode",
      (
        SELECT t2."expirationDate"
        FROM "Inventory_Transactions" t2
        WHERE t2."Product_ID" = p.id
          AND t2."expirationDate" IS NOT NULL
        ORDER BY t2."timestamp" DESC
        LIMIT 1
      ) AS "expirationDate",
      (
        SELECT MAX(r."timestamp")
        FROM "Inventory_Transactions" r
        WHERE r."Product_ID" = p.id
          AND r."Transaction_Type" = 'Receive'::"TransactionType"
      ) AS "lastReceiptAt",
      ${oldestOpenLotReceivedAtSubselect()} AS "oldestOpenLotReceivedAt",
      ${earliestOpenLotExpirationSubselect()} AS "earliestOpenLotExpiration",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "onHand",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) > 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) < 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
          ELSE 0
        END
      ), 0)::float8 AS "onHandCases",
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
      p."isManufactured" AS "isManufactured",
      (COUNT(t.id) > 0) AS "hasStockHistory",
      ${cappedExpiredFloorQtySubselect()} AS "expiredFloorQty",
      ${posCol} AS "posSoldInWindow"
    FROM products p
    LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
    WHERE p."catalogActive" = true AND p.merged_into_id IS NULL
    GROUP BY p.id
  `;
  }
  return rows.map((row) => withDepartmentRef(row, departmentState));
}

/**
 * In-stock catalog rows for `/production`.
 * One grouped ledger scan (on-hand, cases, prep, production, latest expiration,
 * latest receipt). No per-SKU expiration/receipt/POS subqueries.
 * The SQL predicate keeps any row that can survive `buildStockLevel` rounding;
 * `filterLevelsWithAnyStock` then applies the same epsilon the UI uses.
 */
export async function loadProductionInStockLevels(): Promise<StockLevel[]> {
  const departmentState = await loadDepartmentRefState();
  const departmentColumns = departmentSelectSql(departmentState.ready);
  const minOnHandColumn = minOnHandSelectSql(await minOnHandColumnReady());
  const eps = SUB_INVENTORY_STOCK_EPS;
  const [rows, storeDefaults] = await Promise.all([
    prisma.$queryRaw<StockLevelRow[]>`
      SELECT *
      FROM (
        SELECT
          p.id AS "productId",
          p.name,
          p.barcode,
          p.supplier,
          ${departmentColumns},
          p.origin,
          p."unitType"::text AS "unitType",
          p."casePackSize",
          p."receivePackSize",
          p."splitFactor",
          p."yield_multiplier"::float8 AS "yieldMultiplier",
          p."pack_measure_unit" AS "packMeasureUnit",
          p."yield_measure_unit" AS "yieldMeasureUnit",
          p."count_weight_factor"::float8 AS "countWeightFactor",
          p."yieldPct",
          p."standardCost",
          p."receive_case_cost" AS "receiveCaseCost",
          p."parCases",
          ${minOnHandColumn},
          p."case_retail_price" AS "caseRetailPrice",
          p."retailPrice",
          p."regularRetailPrice",
          p."shelfLifeDays",
          p.shelf_life_set_at AS "shelfLifeSetAt",
          p.rotation_mode_set_at AS "rotationModeSetAt",
          p.plu_code AS "pluCode",
          p."pull_sensitivity_days" AS "pullSensitivityDays",
          p."rotation_mode"::text AS "rotationMode",
          (ARRAY_AGG(t."expirationDate" ORDER BY t."timestamp" DESC) FILTER (WHERE t."expirationDate" IS NOT NULL))[1] AS "expirationDate",
          MAX(t."timestamp") FILTER (WHERE t."Transaction_Type" = 'Receive'::"TransactionType") AS "lastReceiptAt",
          ${oldestOpenLotReceivedAtSubselect()} AS "oldestOpenLotReceivedAt",
        ${earliestOpenLotExpirationSubselect()} AS "earliestOpenLotExpiration",
          COALESCE(SUM(
            CASE
              WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
              WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
              ELSE 0
            END
          ), 0)::float8 AS "onHand",
          COALESCE(SUM(
            CASE
              WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) > 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
              WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END) < 0 THEN (CASE WHEN t.qty_cases IS NOT NULL THEN t.qty_cases::float8 ELSE t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0) END)
              ELSE 0
            END
          ), 0)::float8 AS "onHandCases",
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
          p."isManufactured" AS "isManufactured",
          (COUNT(t.id) > 0) AS "hasStockHistory",
          ${cappedExpiredFloorQtySubselect()} AS "expiredFloorQty"
        FROM products p
        INNER JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
        WHERE p."catalogActive" = true
        GROUP BY p.id
      ) grouped
      WHERE grouped."onHand" > ${eps}
         OR grouped."kitchenPrepQty" > ${eps}
         OR grouped."productionQty" > ${eps}
         OR grouped."onHandCases" > 0
    `,
    loadStoreStockDefaults(),
  ]);
  const mappedRows = rows.map((row) => withDepartmentRef(row, departmentState));
  const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(mappedRows);
  const levels = mappedRows.map((row) =>
    stockLevelFromRow(
      row,
      storeDefaults.pullDays,
      storeDefaults.defaultParCases,
      departmentDefaultsForStockRow(row, deptDefaultsLookup)
    )
  );
  return filterLevelsWithAnyStock(levels).sort(compareStockLevels);
}

const posSalesCache = new Map<
  string,
  { at: number; gen: number; value: Promise<StockLevel[]> }
>();

async function loadStockLevelsWithPosSales(lookbackDays: number): Promise<StockLevel[]> {
  const salesDays = parsePosSalesDaysParam(String(lookbackDays), 7);
  const from = posSalesWindowStart(salesDays);
  const [rows, storeDefaults] = await Promise.all([
    queryStockLevelRows(undefined, from),
    loadStoreStockDefaults(),
  ]);
  const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(rows);
  return rows
    .map((row) => ({
      ...stockLevelFromRow(
        row,
        storeDefaults.pullDays,
        storeDefaults.defaultParCases,
        departmentDefaultsForStockRow(row, deptDefaultsLookup)
      ),
      posSalesDays: salesDays,
      posSoldInWindow: Number(row.posSoldInWindow ?? 0),
    }))
    .sort(compareStockLevels);
}

/** Fresh catalog + POS sold in one query (cached per lookback window). */
export function getStockLevelsWithPosSales(
  lookbackDays: number,
  options?: LedgerReadOptions
): Promise<StockLevel[]> {
  const salesDays = parsePosSalesDaysParam(String(lookbackDays), 7);
  const key = `levels-pos-${salesDays}`;
  return rememberLedgerRead(
    posSalesCache,
    key,
    STOCK_CACHE_MS,
    () => loadStockLevelsWithPosSales(lookbackDays),
    options
  );
}

async function loadStockLevelById(productId: string): Promise<StockLevel> {
  const [rows, storeDefaults] = await Promise.all([
    queryStockLevelRows(productId),
    loadStoreStockDefaults(),
  ]);
  const row = rows[0];
  if (!row) throw new Error('Item was not found.');
  const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(rows);
  const level = stockLevelFromRow(
    row,
    storeDefaults.pullDays,
    storeDefaults.defaultParCases,
    departmentDefaultsForStockRow(row, deptDefaultsLookup)
  );
  const [withBreakdown] = await attachFloorDepartmentBreakdowns([level]);
  return withBreakdown;
}

async function loadStockLevels(): Promise<StockLevel[]> {
  const [rows, storeDefaults] = await Promise.all([
    queryStockLevelRows(),
    loadStoreStockDefaults(),
  ]);
  const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(rows);
  const levels = rows.map((row) =>
    stockLevelFromRow(
      row,
      storeDefaults.pullDays,
      storeDefaults.defaultParCases,
      departmentDefaultsForStockRow(row, deptDefaultsLookup)
    )
  );
  const withBreakdown = await attachFloorDepartmentBreakdowns(levels.sort(compareStockLevels));
  return withBreakdown;
}

export function getStockLevels(options?: LedgerReadOptions): Promise<StockLevel[]> {
  return rememberLedgerRead(stockCache, 'levels', STOCK_CACHE_MS, loadStockLevels, options);
}

async function readStockLevel(productId: string): Promise<StockLevel> {
  return loadStockLevelById(productId);
}

/** One SKU — single aggregated SQL round-trip (moves, sales, levels API). */
export function getStockLevel(productId: string): Promise<StockLevel> {
  return loadStockLevelById(productId);
}

export async function applyRetailMarkdown(
  productId: string,
  staffId: string,
  discountPct: number = 30
): Promise<{ level: StockLevel }> {
  const actor = staffId.trim() || 'staff-floor';
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Item was not found.');

  const writeCtx = await resolveOperationalWriteStoreContext();
  const floorQty = writeCtx.storeScope?.multiStore
    ? await readScopedLocationOnHand(
        prisma,
        productId,
        InventoryLocation.Retail_Floor,
        writeCtx.storeScope
      )
    : await getCurrentStock(productId, InventoryLocation.Retail_Floor);
  if (!(floorQty > 0)) throw new Error('Nothing is on the retail floor to mark down.');

  const margin = product.targetMargin > 0 ? product.targetMargin : 0.4;
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const derivedPrice = cost > 0 ? Number((cost / (1 - margin)).toFixed(2)) : null;
  const shelfPrice = product.retailPrice ?? derivedPrice;
  if (shelfPrice === null || shelfPrice <= 0) {
    throw new Error('Set a retail price before applying a markdown.');
  }

  const validDiscountPct = Math.max(5, Math.min(90, Math.round(discountPct || 30)));
  const regular = product.regularRetailPrice ?? shelfPrice;
  const targetMultiplier = (100 - validDiscountPct) / 100;
  const targetPrice = Number((regular * targetMultiplier).toFixed(2));

  // If already at or within 1 cent of the target discount, return current stock level
  if (
    product.regularRetailPrice &&
    product.retailPrice &&
    Math.abs(product.retailPrice - targetPrice) < 0.02
  ) {
    return { level: await readStockLevel(productId) };
  }

  const regularToStore = product.regularRetailPrice ?? regular;
  const referenceId = `MD-${Date.now()}`;
  const revenueImpact = markdownRevenueImpact(floorQty, regularToStore, targetPrice);

  await prisma.$transaction(async (tx) => {
    await tx.markdownEvent.create({
      data: {
        storeId: (await storeIdForWrite()) ?? undefined,
        productId,
        staffId: actor,
        quantityUnits: floorQty,
        regularPrice: regularToStore,
        markdownPrice: targetPrice,
        discountPct: validDiscountPct,
        revenueImpact,
        referenceId,
      },
    });
    await tx.product.update({
      where: { id: productId },
      data: {
        regularRetailPrice: regularToStore,
        retailPrice: targetPrice,
      },
    });
  });
  invalidateInventoryCaches();
  return { level: await readStockLevel(productId) };
}

async function applyAdminShelfLocationDelta(
  tx: LotTx,
  input: {
    productId: string;
    staffId: string;
    referenceId: string;
    unitCost: number;
    location: InventoryLocation;
    delta: number;
    shelfLabel: 'floor' | 'deli';
    pack: ProductPackFields;
    packUnit: string;
    storeScope?: OperationalStoreScope;
    storeId?: string;
  }
): Promise<void> {
  const delta = Number(input.delta.toFixed(4));
  if (Math.abs(delta) < 0.0001) return;
  const { qtyCases, snapshot } = signedCaseDeltaFromSellableQty(
    delta,
    input.pack,
    input.packUnit
  );

  if (delta > 0) {
    await lockProductInventory(tx, input.productId, input.location);
    const priorOnHand = await readScopedLocationOnHand(
      tx,
      input.productId,
      input.location,
      input.storeScope
    );
    const stampedStoreId =
      input.storeId !== undefined ? input.storeId : ((await storeIdForWrite()) ?? undefined);
    const created = await tx.inventoryTransaction.create({
      data: {
        storeId: stampedStoreId,
        productId: input.productId,
        staffId: input.staffId,
        qtyChange: delta,
        ...ledgerQtyCasesFields(qtyCases, snapshot),
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: input.location,
        unitCostAtTime: input.unitCost,
        referenceId: input.referenceId,
        notes: `Admin stock override: add cases (${input.shelfLabel})`,
      },
    });
    await createLotOnReceive(tx, {
      productId: input.productId,
      location: input.location,
      qty: delta,
      priorOnHand,
      unitCostAtTime: input.unitCost,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: created.id,
      skipLock: true,
      storeId: stampedStoreId,
    });
    return;
  }

  const qty = Math.abs(delta);
  await alignLotsToLedger(tx, {
    productId: input.productId,
    location: input.location,
    unitCost: input.unitCost,
    storeScope: input.storeScope,
  });
  const allocations = await consumeLotsFifo(tx, {
    productId: input.productId,
    location: input.location,
    qty,
    unitCost: input.unitCost,
    excludeExpired: false,
    skipLock: true,
    storeScope: input.storeScope,
  });
  const consumedUnitCost = await resolveConsumedUnitCostForStore(tx, {
    productId: input.productId,
    allocations,
    storeScope: input.storeScope,
    fallbackStandardCost: input.unitCost,
  });
  const stampedStoreId =
    input.storeId !== undefined ? input.storeId : ((await storeIdForWrite()) ?? undefined);
  const shrinkRow = await tx.inventoryTransaction.create({
    data: {
        storeId: stampedStoreId,
      productId: input.productId,
      staffId: input.staffId,
      qtyChange: delta,
      ...ledgerQtyCasesFields(qtyCases, snapshot),
      transactionType: TransactionType.Adjustment,
      fromLocation: input.location,
      toLocation: InventoryLocation.Waste_Bin,
      unitCostAtTime: consumedUnitCost,
      referenceId: input.referenceId,
      notes: `Admin stock override: shrink (${input.shelfLabel})`,
    },
  });
  if (allocations.length > 0) {
    await recordLotConsumptions(tx, {
      transactionId: shrinkRow.id,
      productId: input.productId,
      storeId: stampedStoreId ?? null,
      allocations,
    });
  }
}

async function retailShelfSellableOnHand(productId: string): Promise<number> {
  const shelf = await readShelfOnHandPair(productId);
  return Number((shelf.floor + shelf.deli).toFixed(2));
}

export interface SetStockCasesResult {
  level: StockLevel;
  audit: StockOverrideAudit | null;
}

/** Manager override: set shopper-facing cases (floor + deli). Kitchen prep is unchanged. */
export async function setStockCases(
  productId: string,
  cases: number,
  staffId: string,
  staffName?: string | null,
  clientMutationId?: string | null
): Promise<SetStockCasesResult> {
  if (clientMutationId?.trim()) {
    const ref = offlineReferenceId(clientMutationId);
    if (await hasOfflineMutationReference(ref)) {
      return { level: await readStockLevel(productId), audit: null };
    }
  }
  if (!Number.isFinite(cases) || cases < 0) {
    throw new Error('Cases must be zero or greater.');
  }
  const actor = staffId.trim() || 'staff-admin';
  const writeCtx = await resolveOperationalWriteStoreContext();
  const [product, shelf, storeDefaults] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId } }),
    readScopedShelfOnHandPair(prisma, productId, writeCtx.storeScope),
    loadStoreStockDefaults(),
  ]);
  if (!product) throw new Error('Item was not found.');
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const sellable = packFields.casePackSize;
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  const currentShelfUnits = Number((shelf.floor + shelf.deli).toFixed(4));
  const { targetUnits, currentCases } = computePhysicalCountOverride({
    countedCases: cases,
    currentShelfUnits,
    sellablePerCase: sellable,
  });
  const { floorDelta, deliDelta } = planShelfAdjustment({
    targetUnits,
    floorOnHand: shelf.floor,
    deliOnHand: shelf.deli,
  });
  const stockRows = await queryStockLevelRows(productId);
  if (Math.abs(cases - currentCases) < 0.0001 && Math.abs(floorDelta) < 0.0001 && Math.abs(deliDelta) < 0.0001) {
    const row = stockRows[0];
    if (!row) throw new Error('Item was not found.');
    const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(stockRows);
    return {
      level: stockLevelFromRow(
        row,
        storeDefaults.pullDays,
        storeDefaults.defaultParCases,
        departmentDefaultsForStockRow(row, deptDefaultsLookup)
      ),
      audit: await getLastStockOverrideAudit(productId),
    };
  }

  let audit: StockOverrideAudit | null = null;
  const wroteOverride =
    Math.abs(floorDelta) >= 0.0001 || Math.abs(deliDelta) >= 0.0001;

  if (wroteOverride) {
    const unitCost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
    const referenceId = clientMutationId?.trim()
      ? offlineReferenceId(clientMutationId)
      : `ADJ-${Date.now()}`;
    const overrideTs = new Date();
    await prisma.$transaction(async (tx) => {
      await applyAdminShelfLocationDelta(tx, {
        productId,
        staffId: actor,
        referenceId,
        unitCost,
        location: InventoryLocation.Retail_Floor,
        delta: floorDelta,
        shelfLabel: 'floor',
        pack: packFields,
        packUnit,
        storeScope: writeCtx.storeScope,
        storeId: writeCtx.storeId,
      });
      await applyAdminShelfLocationDelta(tx, {
        productId,
        staffId: actor,
        referenceId,
        unitCost,
        location: InventoryLocation.Deli_Grab_N_Go,
        delta: deliDelta,
        shelfLabel: 'deli',
        pack: packFields,
        packUnit,
        storeScope: writeCtx.storeScope,
        storeId: writeCtx.storeId,
      });
    }, LEDGER_WRITE_TX);
    audit = {
      timestamp: overrideTs.toISOString(),
      staffId: actor,
      staffName: staffName?.trim() || null,
      notes: 'Admin stock override',
    };
  } else {
    audit = await getLastStockOverrideAudit(productId);
  }

  invalidateInventoryCaches();
  const rows = await queryStockLevelRows(productId);
  const row = rows[0];
  if (!row) throw new Error('Item was not found.');
  const deptDefaultsLookup = await loadDepartmentDefaultsForStockRows(rows);
  return {
    level: stockLevelFromRow(
      row,
      storeDefaults.pullDays,
      storeDefaults.defaultParCases,
      departmentDefaultsForStockRow(row, deptDefaultsLookup)
    ),
    audit,
  };
}

/** Admin-only: hide SKU from catalogs. Does not delete ledger history. */
export async function removeProductFromCatalog(productId: string): Promise<void> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, isManufactured: true },
  });
  if (!product) throw new Error('Product not found.');
  if (product.isManufactured) {
    throw new Error('Manufactured items cannot be removed from the purchase catalog.');
  }
  await prisma.product.update({
    where: { id: productId },
    data: { catalogActive: false },
  });
  invalidateInventoryCaches();
}

export function parsePluCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d{4,5}$/.test(trimmed)) {
    throw new Error('PLU must be 4 or 5 digits.');
  }
  return trimmed;
}

export async function setProductShelfLifeDays(
  productId: string,
  shelfLifeDays: number
): Promise<StockLevel> {
  if (!Number.isFinite(shelfLifeDays) || shelfLifeDays < 1 || shelfLifeDays > 365) {
    throw new Error('Freshness window must be between 1 and 365 days.');
  }
  await prisma.product.update({
    where: { id: productId },
    data: { shelfLifeDays: Math.round(shelfLifeDays), shelfLifeSetAt: new Date() },
  });
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export async function clearProductShelfLifeOverride(productId: string): Promise<StockLevel> {
  await prisma.product.update({
    where: { id: productId },
    data: { shelfLifeSetAt: null },
  });
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export async function setProductPluCode(productId: string, pluCode: string | null): Promise<StockLevel> {
  const parsed = parsePluCode(pluCode);
  await prisma.product.update({
    where: { id: productId },
    data: { pluCode: parsed },
  });
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

const MAX_ASSIGN_BARCODE_ATTEMPTS = 8;

export type AssignInStoreBarcodeDeps = {
  findProductBarcode: (id: string) => Promise<string | null | undefined>;
  claimBarcode: (id: string, barcode: string) => Promise<number>;
  barcodeExists: (candidate: string) => Promise<boolean>;
  generateBarcode: (exists: (candidate: string) => Promise<boolean>) => Promise<string>;
  readStock: (id: string) => Promise<StockLevel>;
  invalidateCaches: () => void;
};

async function defaultAssignInStoreBarcodeDeps(): Promise<AssignInStoreBarcodeDeps> {
  const { generateUniqueInStoreBarcode } = await import('@/lib/domains/catalog/inStoreBarcode');
  return {
    findProductBarcode: async (id) => {
      const row = await prisma.product.findUnique({
        where: { id },
        select: { barcode: true },
      });
      return row?.barcode;
    },
    claimBarcode: async (id, barcode) => {
      const updated = await prisma.product.updateMany({
        where: { id, barcode: null },
        data: { barcode },
      });
      return updated.count;
    },
    barcodeExists: async (candidate) => {
      const row = await prisma.product.findFirst({
        where: { barcode: candidate },
        select: { id: true },
      });
      return Boolean(row);
    },
    generateBarcode: (exists) => generateUniqueInStoreBarcode(exists),
    readStock: (id) => readStockLevel(id),
    invalidateCaches: () => invalidateInventoryCaches(),
  };
}

export async function assignInStoreBarcode(
  productId: string,
  deps?: AssignInStoreBarcodeDeps
): Promise<StockLevel> {
  const resolved = deps ?? (await defaultAssignInStoreBarcodeDeps());
  const currentBarcode = await resolved.findProductBarcode(productId);
  if (!deps) {
    const productRow = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, barcode: true },
    });
    if (!productRow) throw new Error('Product not found.');
    if (productRow.barcode?.trim()) {
      return resolved.readStock(productId);
    }
  } else if (currentBarcode?.trim()) {
    return resolved.readStock(productId);
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ASSIGN_BARCODE_ATTEMPTS; attempt += 1) {
    const barcode = await resolved.generateBarcode(resolved.barcodeExists);
    try {
      const claimed = await resolved.claimBarcode(productId, barcode);
      if (claimed === 1) {
        resolved.invalidateCaches();
        return resolved.readStock(productId);
      }
      const afterRace = (await resolved.findProductBarcode(productId))?.trim();
      if (afterRace) {
        return resolved.readStock(productId);
      }
    } catch (error) {
      lastError = error;
      if (prismaErrorCode(error) === 'P2002') {
        continue;
      }
      throw error;
    }
  }
  if (lastError instanceof Error && lastError.message.trim()) {
    throw new Error(
      `Could not assign a unique in-store barcode. ${lastError.message}`.trim()
    );
  }
  throw new Error('Could not assign a unique in-store barcode. Try again.');
}

export type OpenLotRow = {
  id: string;
  location: string;
  qtyRemaining: number;
  receivedAt: string;
  expirationDate: string | null;
};

export async function listOpenInventoryLots(productId: string): Promise<OpenLotRow[]> {
  const lots = await prisma.inventoryLot.findMany({
    where: { productId, qtyRemaining: { gt: 0 } },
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

export async function setInventoryLotExpiration(input: {
  lotId: string;
  productId: string;
  expirationDate: string | null;
}): Promise<void> {
  const operationalStore = await getOperationalStoreForRequest();
  const lot = await prisma.inventoryLot.findFirst({
    where: { id: input.lotId, productId: input.productId },
    select: { receivedAt: true, storeId: true },
  });
  if (!lot || !operationalStoreOwnsRow(lot.storeId, operationalStore)) {
    throw new Error('Lot not found.');
  }
  const next =
    input.expirationDate === null || input.expirationDate === ''
      ? null
      : new Date(input.expirationDate);
  if (next && Number.isFinite(next.getTime()) && torontoYmd(next) < torontoYmd(lot.receivedAt)) {
    throw new Error('Expiration date cannot be before the received date.');
  }
  await prisma.inventoryLot.update({
    where: { id: input.lotId },
    data: { expirationDate: next },
  });
  invalidateInventoryCaches();
}

export async function setProductBarcode(
  productId: string,
  barcode: string | null
): Promise<StockLevel> {
  const next = barcode?.trim().slice(0, 64) || null;
  try {
    await prisma.product.update({
      where: { id: productId },
      data: { barcode: next },
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw new ProductBarcodeConflictError();
    }
    throw error;
  }
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export async function setSupplier(productId: string, supplier: string): Promise<StockLevel> {
  const nextSupplier = supplier.trim();
  if (!nextSupplier) {
    throw new Error('Supplier is required.');
  }
  await prisma.product.update({
    where: { id: productId },
    data: { supplier: nextSupplier },
  });
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export async function updateCase(input: {
  productId: string;
  packSize: number;
  splitFactor: number;
  retailUnit: string;
  retailPrice?: number;
  caseRetailPrice?: number | null;
  caseCost?: number;
  yieldMultiplier?: number;
  packMeasureUnit?: string | null;
  yieldMeasureUnit?: string | null;
  countWeightFactor?: number | null;
  confirmUnitCostChange?: boolean;
  yieldPct?: number;
}): Promise<StockLevel> {
  const existing = await prisma.product.findUnique({
    where: { id: input.productId },
    select: {
      standardCost: true,
      yieldMultiplier: true,
      casePackSize: true,
      receivePackSize: true,
      splitFactor: true,
      countWeightFactor: true,
      packMeasureUnit: true,
      yieldMeasureUnit: true,
    },
  });
  if (!existing) {
    throw new Error('Product not found.');
  }
  const storedMultiplier = Number(existing.yieldMultiplier);
  let multiplier = roundYieldMultiplier(
    input.yieldMultiplier !== undefined
      ? input.yieldMultiplier
      : Number.isFinite(storedMultiplier) && storedMultiplier > 0
        ? storedMultiplier
        : 1
  );
  const packUnit = input.packMeasureUnit ?? null;
  const yieldUnit = input.yieldMeasureUnit ?? input.retailUnit;
  const writingMeasureUnits =
    input.packMeasureUnit !== undefined || input.yieldMeasureUnit !== undefined;
  const effectivePackUnit =
    input.packMeasureUnit !== undefined ? input.packMeasureUnit : existing.packMeasureUnit;
  const effectiveYieldUnit =
    input.yieldMeasureUnit !== undefined ? input.yieldMeasureUnit : existing.yieldMeasureUnit;
  const storedCountWeightFactor =
    existing.countWeightFactor == null ? null : Number(existing.countWeightFactor);
  const effectiveCountWeightFactor =
    input.countWeightFactor !== undefined ? input.countWeightFactor : storedCountWeightFactor;
  let catalog = writingMeasureUnits ? await listCatalogUnits(false) : [];
  if (
    catalog.length === 0 &&
    effectivePackUnit &&
    effectiveYieldUnit &&
    (writingMeasureUnits || input.countWeightFactor !== undefined || storedCountWeightFactor != null)
  ) {
    catalog = await listCatalogUnits(false);
  }
  const pairCatalog = catalog.length > 0 ? catalog : undefined;
  const crossTypePair = isCountWeightPair(effectivePackUnit, effectiveYieldUnit, pairCatalog);
  const storedCrossTypePair = isCountWeightPair(
    existing.packMeasureUnit,
    existing.yieldMeasureUnit,
    pairCatalog
  );
  const validCountWeightFactor = crossTypeSellableMultiplier(effectiveCountWeightFactor);
  const countWeightAllowed = countWeightPairAllowed(
    effectivePackUnit,
    effectiveYieldUnit,
    validCountWeightFactor,
    pairCatalog
  );
  if (crossTypePair && countWeightAllowed && validCountWeightFactor != null) {
    multiplier = roundYieldMultiplier(validCountWeightFactor);
  }
  const issueFactor =
    crossTypePair && countWeightAllowed && validCountWeightFactor != null
      ? validCountWeightFactor
      : input.countWeightFactor;
  const invalid =
    writingMeasureUnits && catalog.length > 0
      ? pricingUnitsIssue({
          packSize: input.packSize,
          multiplier,
          splitFactor: input.splitFactor,
          packUnit,
          yieldUnit,
          catalog,
          countWeightFactor: issueFactor,
        })
      : validateYieldInputs({
          packSize: input.packSize,
          multiplier,
          splitFactor: input.splitFactor,
          packUnit,
          yieldUnit,
        });
  if (crossTypePair && !countWeightAllowed) {
    if (invalid) {
      throw new YieldPricingError(invalid);
    }
    const fallback =
      catalog.length > 0
        ? pricingUnitsIssue({
            packSize: input.packSize,
            multiplier,
            splitFactor: input.splitFactor,
            packUnit: effectivePackUnit,
            yieldUnit: effectiveYieldUnit,
            catalog,
          })
        : validateYieldInputs({
            packSize: input.packSize,
            multiplier,
            splitFactor: input.splitFactor,
            packUnit: effectivePackUnit ?? undefined,
            yieldUnit: effectiveYieldUnit ?? undefined,
          });
    if (fallback) {
      throw new YieldPricingError(fallback);
    }
  } else if (invalid && !(crossTypePair && countWeightAllowed)) {
    throw new YieldPricingError(invalid);
  } else if (crossTypePair && countWeightAllowed) {
    const factorIssue =
      writingMeasureUnits && catalog.length > 0
        ? pricingUnitsIssue({
            packSize: input.packSize,
            multiplier,
            splitFactor: input.splitFactor,
            packUnit,
            yieldUnit,
            catalog,
            countWeightFactor: validCountWeightFactor,
          })
        : validateYieldInputs({
            packSize: input.packSize,
            multiplier,
            splitFactor: input.splitFactor,
          });
    if (factorIssue) {
      throw new YieldPricingError(factorIssue);
    }
  }
  const resolvedPack =
    catalog.length > 0 && packUnit ? resolveStoredCatalogUnit(packUnit, catalog) : null;
  const resolvedYield =
    catalog.length > 0 && yieldUnit ? resolveStoredCatalogUnit(yieldUnit, catalog) : null;
  const packData = productPackWriteData(input.packSize, input.splitFactor, multiplier);
  const persistCountWeightFactor =
    crossTypePair && countWeightAllowed && validCountWeightFactor != null
      ? validCountWeightFactor
      : input.countWeightFactor === null || (storedCrossTypePair && !crossTypePair)
        ? null
        : undefined;
  const caseRetail =
    input.caseRetailPrice !== undefined && input.caseRetailPrice !== null && input.caseRetailPrice > 0
      ? input.caseRetailPrice
      : input.caseRetailPrice === null
        ? null
        : undefined;
  let standardCost: number | undefined;
  if (input.caseCost !== undefined && Number.isFinite(input.caseCost) && input.caseCost >= 0) {
    const sellable = sellableUnitsPerCase(input.packSize, input.splitFactor, multiplier);
    standardCost =
      sellable > 0
        ? Number((input.caseCost / sellable).toFixed(4))
        : Number(input.caseCost.toFixed(4));
    const warning = unitCostChangeWarning(existing.standardCost ?? 0, standardCost);
    if (warning && !input.confirmUnitCostChange) {
      throw new YieldPricingError(warning, true);
    }
  }
  const oldMultiplier =
    Number.isFinite(storedMultiplier) && storedMultiplier > 0 ? storedMultiplier : 1;
  const oldPackFields = normalizeProductPackFields({
    receivePackSize: existing.receivePackSize,
    splitFactor: existing.splitFactor,
    casePackSize: existing.casePackSize,
    multiplier: oldMultiplier,
  });
  const packSizeChanged =
    Math.abs(oldPackFields.casePackSize - packData.casePackSize) >= 0.000_000_1;

  await prisma.$transaction(async (tx) => {
    if (packSizeChanged) {
      await rescaleOnHandForPackChange(
        tx,
        input.productId,
        oldPackFields.casePackSize,
        packData.casePackSize
      );
    }
    await tx.product.update({
      where: { id: input.productId },
      data: {
        ...packData,
        unitType: unitTypeFor(resolvedYield?.abbreviation ?? yieldUnit),
        ...(crossTypePair && countWeightAllowed && validCountWeightFactor != null
          ? { yieldMultiplier: multiplier, countWeightFactor: validCountWeightFactor }
          : {
              ...(input.yieldMultiplier !== undefined ? { yieldMultiplier: multiplier } : {}),
              ...(persistCountWeightFactor !== undefined
                ? { countWeightFactor: persistCountWeightFactor }
                : {}),
            }),
        ...(input.packMeasureUnit !== undefined
          ? {
              packMeasureUnit: resolvedPack?.abbreviation ?? input.packMeasureUnit,
              ...(resolvedPack ? { packUnitId: resolvedPack.id } : {}),
            }
          : {}),
        ...(input.yieldMeasureUnit !== undefined
          ? {
              yieldMeasureUnit: resolvedYield?.abbreviation ?? input.yieldMeasureUnit,
              ...(resolvedYield ? { yieldUnitId: resolvedYield.id } : {}),
            }
          : {}),
        ...(input.retailPrice !== undefined
          ? { retailPrice: input.retailPrice > 0 ? input.retailPrice : null }
          : {}),
        ...(caseRetail !== undefined ? { caseRetailPrice: caseRetail } : {}),
        ...(standardCost !== undefined ? { standardCost } : {}),
        ...(input.caseCost !== undefined && Number.isFinite(input.caseCost) && input.caseCost >= 0
          ? { receiveCaseCost: Number(input.caseCost.toFixed(4)) }
          : {}),
        ...(input.yieldPct !== undefined && Number.isFinite(input.yieldPct)
          ? { yieldPct: normalizeYieldPct(input.yieldPct) }
          : {}),
      },
    });
  }, LEDGER_WRITE_TX);
  invalidateInventoryCaches();
  return readStockLevel(input.productId);
}

export async function setParCases(productId: string, parCases: number): Promise<StockLevel> {
  const nextPar = normalizeParCases(parCases);
  await prisma.product.update({
    where: { id: productId },
    data: { parCases: nextPar },
  });
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export class MinOnHandMigrationRequiredError extends Error {
  readonly statusCode = 503;

  constructor() {
    super('Minimum on hand requires the latest database migration.');
    this.name = 'MinOnHandMigrationRequiredError';
  }
}

function isMissingMinOnHandColumn(error: unknown): boolean {
  if (prismaErrorCode(error) === 'P2022') return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('42703') || message.includes('min_on_hand_units');
}

export async function setMinOnHandUnits(
  productId: string,
  minOnHandUnits: number | null
): Promise<StockLevel> {
  if (minOnHandUnits !== null && (!Number.isFinite(minOnHandUnits) || minOnHandUnits < 0)) {
    throw new Error('minOnHandUnits must be a finite number greater than or equal to 0.');
  }
  const next = minOnHandUnits === null ? null : Number(minOnHandUnits.toFixed(2));
  try {
    await prisma.product.update({
      where: { id: productId },
      data: { minOnHandUnits: next },
    });
  } catch (error) {
    if (isMissingMinOnHandColumn(error)) {
      throw new MinOnHandMigrationRequiredError();
    }
    throw error;
  }
  minOnHandColumnCache = { at: Date.now(), ready: true };
  invalidateInventoryCaches();
  return readStockLevel(productId);
}

export interface OnHandLookup {
  matched: boolean;
  productId: string | null;
  productName: string | null;
  onHand: number;
}

export async function lookupOnHand(itemName: string): Promise<OnHandLookup> {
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
  const onHand = await getCurrentStock(match.id);
  return {
    matched: true,
    productId: match.id,
    productName: match.name,
    onHand: Number(onHand.toFixed(2)),
  };
}

function unitTypeFor(retailUnit: string): UnitType {
  if (retailUnit === 'lbs') return UnitType.LBS;
  if (retailUnit === 'units' || retailUnit === 'quarts') return UnitType.UNIT;
  if (retailUnit === 'loaf') return UnitType.LOAF;
  if (retailUnit === 'tub') return UnitType.TUB;
  return unitTypeForMeasure(retailUnit) as UnitType;
}

export async function postReceipt(input: {
  itemName: string;
  productId?: string;
  casesReceived: number;
  caseCost: number;
  packSize: number;
  splitFactor: number;
  retailPrice: number;
  caseRetailPrice?: number | null;
  retailUnit?: string;
  /** Printed invoice unit (LB, LBS, KG). A weighed receipt does not rewrite a bag/case pack. */
  invoiceUnit?: string;
  /** Required when the invoice pack differs from the saved catalog pack. */
  packChangeChoice?: PackChangeChoice;
  staffId?: string;
  targetMargin?: number;
  supplier?: string | null;
  /** Chosen on the invoice line. Ignored when departmentAssumed is set. */
  department?: string | null;
  departmentAssumed?: boolean;
  category?: string | null;
  /** Receive-screen pick used only when the line, supplier, category, and name are silent. */
  screenDepartment?: string | null;
  /** Persisted delivery UUID. A repeat of the same payload returns the original receipt. */
  externalLogId?: string;
  catalogCreateNew?: boolean;
  /** Appended to the receipt note when a manager confirmed a price override. */
  priceOverrideAuditNote?: string;
  delivery?: {
    payloadHash: string;
    productId?: string | null;
  };
}, db?: LotTx, nameCatalog?: PurchaseProductNameCatalog): Promise<PostedReceipt | SkippedReceipt | ConflictReceipt> {
  let packData: ReturnType<typeof productPackWriteData>;
  try {
    packData = productPackWriteData(input.packSize, input.splitFactor);
  } catch {
    return { posted: false, reason: 'Pack size did not produce any retail units.' };
  }
  const unitsPerCase = packData.casePackSize;
  const unitsAdded = Number((input.casesReceived * unitsPerCase).toFixed(4));
  if (!(unitsAdded > 0)) {
    return { posted: false, reason: 'Pack size did not produce any retail units.' };
  }

  const unitCost = unitsPerCase > 0 ? input.caseCost / unitsPerCase : input.caseCost;
  let committedUnits = unitsAdded;
  const supplierLabel = input.supplier?.trim() || 'Received at the dock';
  const deliveryId = input.externalLogId?.trim().toLowerCase() ?? '';
  const idempotencyKey = deliveryId ? `recv:${deliveryId}` : '';
  const referenceId = idempotencyKey || `RCV-${Date.now()}`;
  const payloadHash = input.delivery?.payloadHash ?? '';
  let posted:
    | { product: { id: string; name: string }; created: { id: string } }
    | { replay: { catalogProductId: string | null; productName: string; unitsAdded: number; transactionId: string | null } };
  const run = async (tx: LotTx) => {
    const writeCtx = await resolveOperationalWriteStoreContext();
    if (deliveryId && payloadHash) {
      const existing = await tx.receivingDelivery.findUnique({
        where: { id: deliveryId },
        select: {
          storeId: true,
          payloadHash: true,
          catalogProductId: true,
          productName: true,
          unitsAdded: true,
          transactionId: true,
        },
      });
      if (existing) {
        assertReceivingDeliveryOwnedByWriteStore(existing.storeId, writeCtx.storeScope);
        if (existing.payloadHash !== payloadHash) throw new ReceivingDeliveryConflict();
        return {
          replay: {
            catalogProductId: existing.catalogProductId,
            productName: existing.productName,
            unitsAdded: existing.unitsAdded,
            transactionId: existing.transactionId,
          },
        };
      }
    }
    const deptRefs = await loadDepartmentWriteRefs(tx);
    const knownDepartmentCodes = activeReceivingDepartmentCodes(deptRefs);
    const resolvedDepartment = resolveReceivingDepartmentCode(
      {
        itemName: input.itemName,
        explicitDepartment: input.department,
        departmentAssumed: input.departmentAssumed,
        supplier: input.supplier,
        category: input.category,
        screenDepartment: input.screenDepartment,
      },
      knownDepartmentCodes
    );
    const ensured = await findOrCreatePurchaseProduct(
      {
        itemName: input.itemName,
        productId: input.productId,
        receivePackSize: input.packSize,
        splitFactor: input.splitFactor,
        casePackSize: unitsPerCase,
        unitCost: Number(unitCost.toFixed(4)),
        retailUnit: input.retailUnit,
        supplier: supplierLabel,
        department: resolvedDepartment ?? undefined,
        catalogCreateNew: input.catalogCreateNew,
      },
      tx,
      nameCatalog
    );
    if (!ensured) {
      const message = receivingDepartmentRequiredMessage(input.itemName);
      throw new InventoryLedgerError(message, 'DEPARTMENT_REQUIRED', 400, {
        field: 'department',
        fieldErrors: [
          {
            field: 'department',
            itemName: input.itemName,
            ...(deliveryId ? { externalLogId: deliveryId } : {}),
            message,
          },
        ],
      });
    }
    const productId = ensured.id;
    const storedPack = await tx.product.findUnique({
      where: { id: productId },
      select: {
        yieldMultiplier: true,
        casePackSize: true,
        receivePackSize: true,
        splitFactor: true,
        standardCost: true,
        receiveCaseCost: true,
        packMeasureUnit: true,
        unitType: true,
      },
    });
    let packForSave = packFieldsPreservingMultiplier({
      packSize: input.packSize,
      splitFactor: input.splitFactor,
      storedMultiplier: storedPack?.yieldMultiplier == null ? null : Number(storedPack.yieldMultiplier),
    });
    const preserveCasePack = shouldPreserveCasePackOnWeighedReceipt(
      weighedLineUnitFromPost({
        invoiceUnit: input.invoiceUnit,
        retailUnit: input.retailUnit,
      }),
      {
        packMeasureUnit: storedPack?.packMeasureUnit,
        unitType: storedPack?.unitType,
        receivePackSize: storedPack?.receivePackSize,
        receiveCaseCost: storedPack?.receiveCaseCost,
      }
    );
    const packMismatch = detectPackSizeMismatch({
      productId,
      productName: ensured.name,
      savedReceivePackSize: storedPack?.receivePackSize,
      savedCasePackSize: storedPack?.casePackSize,
      savedSplitFactor: storedPack?.splitFactor,
      savedYieldMultiplier:
        storedPack?.yieldMultiplier == null ? null : Number(storedPack.yieldMultiplier),
      incomingPackSize: input.packSize,
      incomingSplitFactor: input.splitFactor,
      preserveCasePack,
      createdInThisReceipt: ensured.created,
    });
    const packChangeChoice = parsePackChangeChoice(input.packChangeChoice);
    if (packMismatch && !packChangeChoice) {
      throw new InventoryLedgerError(
        `Invoice pack (${packMismatch.incomingPackSize}) differs from saved pack (${packMismatch.savedPackSize}). Choose Keep saved pack or Update pack.`,
        PACK_CHANGE_CONFIRMATION_REQUIRED_CODE,
        409,
        packMismatch
      );
    }
    const keepSavedPack = packMismatch != null && packChangeChoice === 'keep_saved';
    if (keepSavedPack && storedPack && packMismatch) {
      const savedSplit =
        storedPack.splitFactor && storedPack.splitFactor > 0 ? storedPack.splitFactor : 1;
      const savedReceive =
        storedPack.receivePackSize != null && storedPack.receivePackSize > 0
          ? storedPack.receivePackSize
          : packMismatch.savedPackSize;
      packForSave = packFieldsPreservingMultiplier({
        packSize: savedReceive,
        splitFactor: savedSplit,
        storedMultiplier: storedPack.yieldMultiplier == null ? null : Number(storedPack.yieldMultiplier),
      });
      if (storedPack.casePackSize != null && storedPack.casePackSize > 0) {
        packForSave = { ...packForSave, casePackSize: storedPack.casePackSize };
      }
    }
    const skipPackWrite = preserveCasePack || keepSavedPack;
    const guarded = resolveSafeReceivingUnitCost({
      caseCost: input.caseCost,
      packSize: keepSavedPack && packMismatch ? packMismatch.savedPackSize : input.packSize,
      casePackSize: packForSave.casePackSize,
      existingCasePackSize: storedPack?.casePackSize,
      existingStandardCost: storedPack?.standardCost,
      existingReceiveCaseCost: storedPack?.receiveCaseCost,
    });
    if (!preserveCasePack && !keepSavedPack && guarded.normalizedFromCaseCost && storedPack) {
      const packSizeForSave =
        storedPack.receivePackSize != null && storedPack.receivePackSize > 1
          ? storedPack.receivePackSize
          : storedPack.casePackSize ?? 1;
      const split = storedPack.splitFactor && storedPack.splitFactor > 0 ? storedPack.splitFactor : 1;
      packForSave = packFieldsPreservingMultiplier({
        packSize: packSizeForSave,
        splitFactor: split,
        storedMultiplier: storedPack.yieldMultiplier == null ? null : Number(storedPack.yieldMultiplier),
      });
    }
    const lineUnits = Number((input.casesReceived * packForSave.casePackSize).toFixed(4));
    const lineUnitCost = !preserveCasePack && !keepSavedPack && guarded.normalizedFromCaseCost
      ? guarded.unitCost
      : packForSave.casePackSize > 0
        ? input.caseCost / packForSave.casePackSize
        : input.caseCost;
    if (!preserveCasePack && unitCostRoundsToZero(input.caseCost, lineUnitCost)) {
      throw new InventoryLedgerError(
        'Unit cost rounds to $0.0000 — check pack size and case cost.',
        'UNIT_COST_ROUNDS_TO_ZERO',
        409
      );
    }
    committedUnits = lineUnits;
    const product = await tx.product.update({
      where: { id: productId },
      data: {
        ...(skipPackWrite ? {} : packForSave),
        ...(skipPackWrite ? {} : { unitType: unitTypeFor(input.retailUnit ?? 'units') }),
        ...(preserveCasePack
          ? {}
          : {
              standardCost: Number(lineUnitCost.toFixed(4)),
              receiveCaseCost: Number(input.caseCost.toFixed(4)),
            }),
        supplier: supplierLabel,
        ...(input.retailPrice > 0 ? { retailPrice: input.retailPrice } : {}),
        ...(input.caseRetailPrice !== undefined &&
        input.caseRetailPrice !== null &&
        input.caseRetailPrice > 0
          ? { caseRetailPrice: input.caseRetailPrice }
          : {}),
        ...(input.targetMargin !== undefined && input.targetMargin >= 0
          ? { targetMargin: input.targetMargin }
          : {}),
      },
      select: { id: true, name: true, shelfLifeDays: true, rotationMode: true },
    });
    const shelfDays = product.shelfLifeDays > 0 ? product.shelfLifeDays : 7;
    const expirationDate =
      product.rotationMode === 'EXPIRATION_DATE'
        ? null
        : new Date(Date.now() + shelfDays * 24 * 60 * 60 * 1000);
    const receiptSnapshot = productYieldSnapshot({
      receivePackSize: input.packSize,
      splitFactor: input.splitFactor,
      packUnit: input.retailUnit,
    });
    const casesReceived = Number(input.casesReceived.toFixed(6));
    const overrideNote = input.priceOverrideAuditNote?.trim() ?? '';
    const receiptNotes = overrideNote
      ? `Received ${input.casesReceived} cases of ${input.itemName} Manager price override: ${overrideNote}`
      : `Received ${input.casesReceived} cases of ${input.itemName}`;
    await lockProductInventory(tx, product.id, InventoryLocation.Retail_Floor);
    const priorOnHand = await readScopedLocationOnHand(
      tx,
      product.id,
      InventoryLocation.Retail_Floor,
      writeCtx.storeScope
    );
    const created = await tx.inventoryTransaction.create({
      data: {
        storeId: writeCtx.storeId,
        productId: product.id,
        staffId: input.staffId?.trim() || 'staff-receiver-01',
        qtyChange: lineUnits,
        ...ledgerQtyCasesFields(casesReceived, receiptSnapshot),
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: Number(lineUnitCost.toFixed(4)),
        referenceId,
        expirationDate,
        notes: receiptNotes,
      },
    });
    await createLotOnReceive(tx, {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qty: lineUnits,
      priorOnHand,
      unitCostAtTime: Number(lineUnitCost.toFixed(4)),
      expirationDate,
      receiveReferenceId: referenceId,
      receiveTransactionId: created.id,
      skipLock: true,
      storeId: writeCtx.storeId,
    });
    if (deliveryId && payloadHash) {
      await tx.receivingDelivery.create({
        data: {
        storeId: writeCtx.storeId,
          id: deliveryId,
          payloadHash,
          itemName: input.itemName,
          productId: input.delivery?.productId?.trim() || null,
          casesReceived: input.casesReceived,
          caseCost: input.caseCost,
          packSize: input.packSize,
          splitFactor: input.splitFactor,
          unitsAdded: lineUnits,
          transactionId: created.id,
          catalogProductId: product.id,
          productName: product.name,
        },
        select: { id: true },
      });
    }
    if (idempotencyKey) {
      await tx.ledgerIdempotencyKey.create({ data: { key: idempotencyKey } });
    }
    return { product, created };
  };
  try {
    posted = db ? await run(db) : await prisma.$transaction(run, LEDGER_WRITE_TX);
  } catch (error) {
    if (db) throw error;
    const uniqueViolation =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002';
    if (idempotencyKey && uniqueViolation) {
      const existing = deliveryId
        ? await prisma.receivingDelivery.findUnique({
            where: { id: deliveryId },
            select: {
              storeId: true,
              payloadHash: true,
              catalogProductId: true,
              productName: true,
              unitsAdded: true,
              transactionId: true,
            },
          })
        : null;
      if (!existing) {
        throw new ReceivingDeliveryConflict(
          'This delivery id is already recorded. Existing ledger history was not changed, and this post was not applied.'
        );
      }
      const replayWriteCtx = await resolveOperationalWriteStoreContext();
      assertReceivingDeliveryOwnedByWriteStore(existing.storeId, replayWriteCtx.storeScope);
      if (!payloadHash || existing.payloadHash !== payloadHash) {
        throw new ReceivingDeliveryConflict();
      }
      const productId = existing.catalogProductId ?? '';
      return {
        posted: true,
        idempotent: true,
        productId,
        productName: existing.productName,
        unitsAdded: existing.unitsAdded,
        onHand: productId ? await retailShelfSellableOnHand(productId) : 0,
        transactionId: existing.transactionId ?? '',
      };
    }
    throw error;
  }

  if ('replay' in posted) {
    const productId = posted.replay.catalogProductId ?? '';
    return {
      posted: true,
      idempotent: true,
      productId,
      productName: posted.replay.productName,
      unitsAdded: posted.replay.unitsAdded,
      onHand: productId ? await retailShelfSellableOnHand(productId) : 0,
      transactionId: posted.replay.transactionId ?? '',
    };
  }

  if (!db) invalidateInventoryCaches();
  const onHand = await retailShelfSellableOnHand(posted.product.id);
  return {
    posted: true,
    productId: posted.product.id,
    productName: posted.product.name,
    unitsAdded: committedUnits,
    onHand,
    transactionId: posted.created.id,
  };
}

/** Receive known catalog SKUs (invoice OCR confirm, POS backfill). Sets cost, expiration, and optional retail price. */
export async function postProductReceipt(
  input: {
    productId: string;
    quantityUnits: number;
    unitCostAtTime: number;
    staffId: string;
    referenceId?: string;
    toLocation?: InventoryLocation;
    notes?: string;
    retailPrice?: number;
  },
  db?: LotTx
): Promise<{ transactionId: string; productId: string; unitsAdded: number; onHand: number }> {
  const productId = input.productId?.trim();
  if (!productId) throw new Error('productId is required.');
  const unitsAdded = Number(Math.abs(input.quantityUnits).toFixed(4));
  if (!(unitsAdded > 0)) throw new Error('Receive quantity must be greater than zero.');

  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Product was not found.');

  const guardedUnit = guardLotUnitCost({
    unitCost: input.unitCostAtTime,
    existingStandardCost: product.standardCost,
    existingCasePackSize: product.casePackSize,
    existingReceiveCaseCost: product.receiveCaseCost,
  });
  const unitCost = Number(Math.max(0, guardedUnit.unitCost).toFixed(4));
  const shelfDays = product.shelfLifeDays > 0 ? product.shelfLifeDays : 7;
  const actor = input.staffId.trim() || 'staff-receiver-01';
  const toLocation = input.toLocation ?? InventoryLocation.Retail_Floor;

  const expirationDate =
    product.rotationMode === 'EXPIRATION_DATE'
      ? null
      : new Date(Date.now() + shelfDays * 24 * 60 * 60 * 1000);
  const referenceId = input.referenceId?.trim() || `RCV-PROD-${Date.now()}`;

  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const receiptSnapshot = productYieldSnapshot({
    receivePackSize: packFields.receivePackSize,
    splitFactor: packFields.splitFactor,
    packUnit: product.unitType === UnitType.LBS ? 'lbs' : 'units',
  });
  const casesReceived =
    packFields.casePackSize > 0
      ? Number((unitsAdded / packFields.casePackSize).toFixed(6))
      : 0;

  const write = async (tx: LotTx) => {
    const writeCtx = await resolveOperationalWriteStoreContext();
    await tx.product.update({
      where: { id: productId },
      data: {
        ...(unitCost > 0 ? { standardCost: unitCost } : {}),
        ...(input.retailPrice !== undefined && input.retailPrice > 0
          ? { retailPrice: input.retailPrice }
          : {}),
      },
    });
    await lockProductInventory(tx, productId, toLocation);
    const priorOnHand = await readScopedLocationOnHand(tx, productId, toLocation, writeCtx.storeScope);
    const row = await tx.inventoryTransaction.create({
      data: {
        storeId: writeCtx.storeId,
        productId,
        staffId: actor,
        qtyChange: unitsAdded,
        ...ledgerQtyCasesFields(casesReceived, receiptSnapshot),
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation,
        unitCostAtTime: unitCost,
        referenceId,
        expirationDate,
        notes: input.notes?.trim() || 'Product receipt',
      },
    });
    await createLotOnReceive(tx, {
      productId,
      location: toLocation,
      qty: unitsAdded,
      priorOnHand,
      unitCostAtTime: unitCost,
      expirationDate,
      receiveReferenceId: referenceId,
      receiveTransactionId: row.id,
      skipLock: true,
      storeId: writeCtx.storeId,
    });
    const onHand = await getCurrentStock(productId, toLocation, tx);
    return {
      transactionId: row.id,
      productId,
      unitsAdded,
      onHand,
    };
  };

  if (db) return write(db);

  const result = await prisma.$transaction(write, LEDGER_WRITE_TX);
  invalidateInventoryCaches();
  return result;
}

/**
 * A move quantity is the caller's number. Omitted, blank, and non-positive values are invalid.
 * A quantity above on-hand is rejected. It is not trimmed down to the balance.
 */
export function explicitMoveQuantity(
  quantity: number,
  onHand: number,
  location: 'floor' | 'production'
): number {
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const qty = Number(quantity.toFixed(4));
  const available = Number(onHand.toFixed(4));
  if (!(qty > 0)) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  if (qty > available) {
    const where = location === 'floor' ? 'on the floor' : 'in production';
    throw new InventoryLedgerError(
      `Quantity ${qty} is more than the ${available} ${where}.`,
      'QTY_OVER_ON_HAND',
      409
    );
  }
  return qty;
}

/** Lock the product, then reject a quantity above the on-hand inside that transaction. */
async function readLockedMoveQuantity(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  quantity: number,
  shelf: 'floor' | 'production',
  emptyMessage: string,
  storeScope?: OperationalStoreScope
): Promise<number> {
  await lockProductInventory(tx, productId, location);
  const onHand = await readScopedLocationOnHand(tx, productId, location, storeScope);
  if (!(onHand > 0)) throw new Error(emptyMessage);
  return explicitMoveQuantity(quantity, onHand, shelf);
}

export async function moveRetailStock(
  productId: string,
  action: 'waste' | 'rescue',
  staffId: string,
  quantity: number,
  clientMutationId?: string | null,
  department?: Department | null
): Promise<{ level: StockLevel; units: number }> {
  if (clientMutationId?.trim()) {
    const ref = offlineReferenceId(clientMutationId);
    if (await hasOfflineMutationReference(ref)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Item was not found.');
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  const actor = staffId.trim() || 'staff-floor';
  const referenceId = clientMutationId?.trim()
    ? offlineReferenceId(clientMutationId)
    : `${action === 'waste' ? 'WASTE' : 'RESCUE'}-${Date.now()}`;

  let qty = 0;
  try {
    await prisma.$transaction(async (tx) => {
      if (clientMutationId?.trim()) {
        await tx.ledgerIdempotencyKey.create({ data: { key: referenceId } });
      }
      const wasteStore = action === 'waste' ? await resolveWasteWriteStoreContext() : undefined;
      const rescueStore =
        action === 'rescue' ? await resolveWasteWriteStoreContext() : undefined;
      qty =
      action === 'waste'
        ? await readLockedWasteMoveQuantity(
            tx,
            productId,
            InventoryLocation.Retail_Floor,
            quantity,
            'floor',
            'Nothing is on the retail floor to move.',
            wasteStore?.storeScope
          )
        : await readLockedMoveQuantity(
            tx,
            productId,
            InventoryLocation.Retail_Floor,
            quantity,
            'floor',
            'Nothing is on the retail floor to move.',
            rescueStore?.storeScope
          );
    const shared = {
      productId,
      staffId: actor,
      unitCostAtTime: cost,
      referenceId,
      fromLocation: InventoryLocation.Retail_Floor,
    };
    if (action === 'waste') {
      const deptFilter = department ?? undefined;
      const allocations = await consumeLotsFifo(tx, {
        productId,
        location: InventoryLocation.Retail_Floor,
        qty,
        unitCost: cost,
        excludeExpired: false,
        expiredFirst: true,
        storeScope: wasteStore?.storeScope,
        ...(deptFilter
          ? { department: deptFilter, catalogDepartment: product.department }
          : {}),
      });
      const wasteUnitCost = await resolveConsumedUnitCostForStore(tx, {
        productId,
        allocations,
        storeScope: wasteStore?.storeScope,
        fallbackStandardCost: cost,
      });
      const caseDelta = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
      const wasteRow = await tx.inventoryTransaction.create({
        data: {
          storeId: wasteStore?.storeId,
          ...shared,
          unitCostAtTime: wasteUnitCost,
          qtyChange: -qty,
          ...ledgerQtyCasesFields(caseDelta.qtyCases, caseDelta.snapshot),
          transactionType: TransactionType.Waste,
          toLocation: InventoryLocation.Waste_Bin,
          notes: 'Discarded from inventory to waste',
        },
      });
      if (allocations.length > 0) {
        await recordLotConsumptions(tx, {
          transactionId: wasteRow.id,
          productId,
          storeId: wasteStore?.storeId ?? null,
          allocations,
        });
      }
      return;
    }

    const rescueStoreId =
      rescueStore?.storeId !== undefined
        ? rescueStore.storeId
        : ((await storeIdForWrite()) ?? undefined);
    const deptFilter = department ?? undefined;
    const rescueAllocations = await transferLotsFifoForStore(
      tx,
      {
        productId,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Kitchen_Prep,
        qty,
        receiveReferenceId: referenceId,
        unitCost: cost,
        excludeExpired: false,
        ...(deptFilter
          ? { fromDepartment: deptFilter, catalogDepartment: product.department }
          : {}),
      },
      rescueStore?.storeScope
    );
    const rescueUnitCost = await resolveConsumedUnitCostForStore(tx, {
      productId,
      allocations: rescueAllocations,
      storeScope: rescueStore?.storeScope,
      fallbackStandardCost: cost,
    });
    const outCase = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
  const inCase = signedCaseDeltaFromSellableQty(qty, packFields, packUnit);
    const rescueOutRow = await tx.inventoryTransaction.create({
      data: {
        storeId: rescueStoreId,
        ...shared,
        unitCostAtTime: rescueUnitCost,
        qtyChange: -qty,
        ...ledgerQtyCasesFields(outCase.qtyCases, outCase.snapshot),
        transactionType: TransactionType.Rescue,
        toLocation: InventoryLocation.Kitchen_Prep,
        notes: 'Transferred from the retail floor to kitchen rescue',
      },
    });
    if (rescueAllocations.length > 0) {
      await recordLotConsumptions(tx, {
        transactionId: rescueOutRow.id,
        productId,
        storeId: rescueStoreId ?? null,
        allocations: rescueAllocations,
      });
    }
    await tx.inventoryTransaction.create({
      data: {
        storeId: rescueStoreId,
        ...shared,
        qtyChange: qty,
        ...ledgerQtyCasesFields(inCase.qtyCases, inCase.snapshot),
        transactionType: TransactionType.Rescue,
        toLocation: InventoryLocation.Kitchen_Prep,
        notes: 'Received in kitchen rescue from the retail floor',
      },
    });
  }, LEDGER_WRITE_TX);
  } catch (error) {
    if (clientMutationId?.trim() && isLedgerIdempotencyConflict(error)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
    throw error;
  }

  invalidateInventoryCaches();
  return { level: await readStockLevel(productId), units: qty };
}

/** Discard quantity from `Kitchen_Prep` into `Waste_Bin` (prep spoilage). */
export async function moveKitchenPrepToWaste(
  productId: string,
  staffId: string,
  quantity: number
): Promise<{ level: StockLevel; units: number }> {
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Item was not found.');
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  let qty = 0;
  await prisma.$transaction(async (tx) => {
    const wasteStore = await resolveWasteWriteStoreContext();
    qty = await readLockedWasteMoveQuantity(
      tx,
      productId,
      InventoryLocation.Kitchen_Prep,
      quantity,
      'production',
      'Nothing is in production prep to discard.',
      wasteStore.storeScope
    );
    const allocations = await consumeLotsFifo(tx, {
      productId,
      location: InventoryLocation.Kitchen_Prep,
      qty,
      unitCost: cost,
      excludeExpired: false,
      expiredFirst: true,
      storeScope: wasteStore.storeScope,
    });
    const wasteUnitCost = await resolveConsumedUnitCostForStore(tx, {
      productId,
      allocations,
      storeScope: wasteStore.storeScope,
      fallbackStandardCost: cost,
    });
    const caseDelta = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
    const wasteRow = await tx.inventoryTransaction.create({
      data: {
        storeId: wasteStore.storeId,
        productId,
        staffId: staffId.trim() || 'staff-kitchen',
        qtyChange: -qty,
        ...ledgerQtyCasesFields(caseDelta.qtyCases, caseDelta.snapshot),
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: wasteUnitCost,
        referenceId: `KITCHEN-WASTE-${Date.now()}`,
        notes: 'Discarded from kitchen prep to waste',
      },
    });
    if (allocations.length > 0) {
      await recordLotConsumptions(tx, {
        transactionId: wasteRow.id,
        productId,
        storeId: wasteStore.storeId ?? null,
        allocations,
      });
    }
  }, LEDGER_WRITE_TX);
  invalidateInventoryCaches();
  return { level: await readStockLevel(productId), units: qty };
}

/** Transfer produced stock from the Production bucket (`Deli_Grab_N_Go`) to `Retail_Floor`. */
export async function moveProductionToFloor(
  productId: string,
  staffId: string,
  quantity: number,
  clientMutationId?: string | null
): Promise<{ level: StockLevel; units: number }> {
  if (clientMutationId?.trim()) {
    const ref = offlineReferenceId(clientMutationId);
    if (await hasOfflineMutationReference(ref)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Item was not found.');
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  const actor = staffId.trim() || 'staff-production';
  const referenceId = clientMutationId?.trim()
    ? offlineReferenceId(clientMutationId)
    : `PROD-FLOOR-${Date.now()}`;

  let qty = 0;
  try {
    await prisma.$transaction(async (tx) => {
      if (clientMutationId?.trim()) {
        await tx.ledgerIdempotencyKey.create({ data: { key: referenceId } });
      }
      const moveStore = await resolveWasteWriteStoreContext();
      await lockProductInventory(tx, productId, InventoryLocation.Deli_Grab_N_Go);
      const prodOnHand = await readScopedLocationOnHand(
        tx,
        productId,
        InventoryLocation.Deli_Grab_N_Go,
        moveStore.storeScope
      );
      qty = await assertProductionMoveWithinAvailable(
        tx,
        productId,
        quantity,
        prodOnHand,
        moveStore.storeId ?? ''
      );
      const moveStoreId =
        moveStore.storeId !== undefined ? moveStore.storeId : ((await storeIdForWrite()) ?? undefined);
      const moveAllocations = await transferLotsFifoForStore(
        tx,
        {
          productId,
          fromLocation: InventoryLocation.Deli_Grab_N_Go,
          toLocation: InventoryLocation.Retail_Floor,
          qty,
          receiveReferenceId: referenceId,
          unitCost: cost,
          excludeExpired: false,
        },
        moveStore.storeScope
      );
      const moveUnitCost = await resolveConsumedUnitCostForStore(tx, {
        productId,
        allocations: moveAllocations,
        storeScope: moveStore.storeScope,
        fallbackStandardCost: cost,
      });
      const outCase = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
      const inCase = signedCaseDeltaFromSellableQty(qty, packFields, packUnit);
      const floorOutRow = await tx.inventoryTransaction.create({
        data: {
        storeId: moveStoreId,
          productId,
          staffId: actor,
          qtyChange: -qty,
          ...ledgerQtyCasesFields(outCase.qtyCases, outCase.snapshot),
          transactionType: TransactionType.Adjustment,
          fromLocation: InventoryLocation.Deli_Grab_N_Go,
          toLocation: InventoryLocation.Retail_Floor,
          unitCostAtTime: moveUnitCost,
          referenceId,
          notes: 'Transferred produced stock from Production to Retail Floor',
        },
      });
      if (moveAllocations.length > 0) {
        await recordLotConsumptions(tx, {
          transactionId: floorOutRow.id,
          productId,
          storeId: moveStoreId ?? null,
          allocations: moveAllocations,
        });
      }
      await tx.inventoryTransaction.create({
        data: {
        storeId: moveStoreId,
          productId,
          staffId: actor,
          qtyChange: qty,
          ...ledgerQtyCasesFields(inCase.qtyCases, inCase.snapshot),
          transactionType: TransactionType.Adjustment,
          fromLocation: InventoryLocation.Deli_Grab_N_Go,
          toLocation: InventoryLocation.Retail_Floor,
          unitCostAtTime: cost,
          referenceId,
          notes: 'Received produced stock on Retail Floor from Production',
        },
      });
    }, LEDGER_WRITE_TX);
  } catch (error) {
    if (clientMutationId?.trim() && isLedgerIdempotencyConflict(error)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
    throw error;
  }

  invalidateInventoryCaches();
  return { level: await readStockLevel(productId), units: qty };
}

/** Discard produced stock from the Production bucket (`Deli_Grab_N_Go`) to `Waste_Bin`. */
export async function moveProductionToWaste(
  productId: string,
  staffId: string,
  quantity: number,
  clientMutationId?: string | null
): Promise<{ level: StockLevel; units: number }> {
  if (clientMutationId?.trim()) {
    const ref = offlineReferenceId(clientMutationId);
    if (await hasOfflineMutationReference(ref)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error('Item was not found.');
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  const actor = staffId.trim() || 'staff-production';
  const referenceId = clientMutationId?.trim()
    ? offlineReferenceId(clientMutationId)
    : `PROD-WASTE-${Date.now()}`;

  let qty = 0;
  try {
    await prisma.$transaction(async (tx) => {
      if (clientMutationId?.trim()) {
        await tx.ledgerIdempotencyKey.create({ data: { key: referenceId } });
      }
      const wasteStore = await resolveWasteWriteStoreContext();
      await lockProductInventory(tx, productId, InventoryLocation.Deli_Grab_N_Go);
      const prodOnHand = await readScopedLocationOnHand(
        tx,
        productId,
        InventoryLocation.Deli_Grab_N_Go,
        wasteStore.storeScope
      );
      qty = await assertProductionMoveWithinAvailable(
        tx,
        productId,
        quantity,
        prodOnHand,
        wasteStore.storeId ?? ''
      );
      const allocations = await consumeLotsFifo(tx, {
        productId,
        location: InventoryLocation.Deli_Grab_N_Go,
        qty,
        unitCost: cost,
        excludeExpired: false,
        expiredFirst: true,
        storeScope: wasteStore.storeScope,
      });
      const wasteUnitCost = await resolveConsumedUnitCostForStore(tx, {
        productId,
        allocations,
        storeScope: wasteStore.storeScope,
        fallbackStandardCost: cost,
      });
      const caseDelta = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
      const wasteRow = await tx.inventoryTransaction.create({
        data: {
          storeId: wasteStore.storeId,
          productId,
          staffId: actor,
          qtyChange: -qty,
          ...ledgerQtyCasesFields(caseDelta.qtyCases, caseDelta.snapshot),
          transactionType: TransactionType.Waste,
          fromLocation: InventoryLocation.Deli_Grab_N_Go,
          toLocation: InventoryLocation.Waste_Bin,
          unitCostAtTime: wasteUnitCost,
          referenceId,
          notes: 'Discarded produced stock from Production to waste',
        },
      });
      if (allocations.length > 0) {
        await recordLotConsumptions(tx, {
          transactionId: wasteRow.id,
          productId,
          storeId: wasteStore.storeId ?? null,
          allocations,
        });
      }
    }, LEDGER_WRITE_TX);
  } catch (error) {
    if (clientMutationId?.trim() && isLedgerIdempotencyConflict(error)) {
      return { level: await readStockLevel(productId), units: 0 };
    }
    throw error;
  }

  invalidateInventoryCaches();
  return { level: await readStockLevel(productId), units: qty };
}

/** Persists volumetric kitchen scrap as Waste rows tagged with `VOL-SCRAP-BUCKET`. */
export async function logVolumetricScrapBuckets(
  buckets: number,
  staffId: string
): Promise<{
  buckets: number;
  referenceId: string;
  preview: ReturnType<typeof buildVolumetricScrapNotes>;
}> {
  if (!Number.isFinite(buckets) || buckets <= 0) {
    throw new Error('Bucket count must be greater than zero.');
  }
  const anchor = await prisma.product.findFirst({
    where: { isManufactured: false },
    select: { id: true },
    orderBy: { name: 'asc' },
  });
  if (!anchor) throw new Error('No catalog product available to anchor scrap ledger rows.');
  const settings = await findLatestStoreSetting();
  const scrapSettings = {
    scrapBucketVolumeL: settings?.scrapBucketVolumeL ?? 20,
    estimatedWeightPerLiterKg: settings?.estimatedWeightPerLiterKg ?? 0.65,
    defaultScrapCostPerKg: settings?.defaultScrapCostPerKg ?? 3.5,
  };
  const qty = Number(buckets.toFixed(4));
  const referenceId = `${VOLUMETRIC_SCRAP_REF_PREFIX}-${Date.now()}`;
  const preview = buildVolumetricScrapNotes(qty, scrapSettings);
  const notes = serializeVolumetricScrapNotes(preview);

  await prisma.$transaction(async (tx) => {
    await tx.inventoryTransaction.create({
      data: {
        storeId: (await storeIdForWrite()) ?? undefined,
        productId: anchor.id,
        staffId: staffId.trim() || 'staff-kitchen',
        qtyChange: 0,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 0,
        referenceId,
        scrapBucketCount: qty,
        notes,
      },
    });
  }, LEDGER_WRITE_TX);

  invalidateInventoryCaches();
  return { buckets: qty, referenceId, preview };
}
