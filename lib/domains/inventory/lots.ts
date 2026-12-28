import { Department, InventoryLocation, Prisma } from '@prisma/client';
import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import { VOLUMETRIC_SCRAP_REF_PREFIX, excludeVolumetricScrapFromStock } from '@/lib/domains/inventory/ledger';
import {
  effectiveRotationModeForLots,
  type DepartmentShelfLifeDefaults,
} from '@/lib/domains/inventory/effectiveShelfLifeSettings';
import {
  isLotExpired,
  isSyntheticExpiration,
  prioritizeExpiredLotsFirst,
  SYNTHETIC_EXPIRATION,
} from '@/lib/domains/inventory/datedProductRotation';
import {
  normalizeRotationMode,
  sortLotsForRotation,
  type RotationMode,
} from '@/lib/domains/inventory/rotationMode';
import {
  LOT_HOLDING_LOCATIONS,
  formatLotShortfallMessage,
  type LocationOnHand,
} from '@/lib/domains/inventory/lotShortfallMessage';
import {
  planTransferLotReconciliation,
  reconcileArrivingLotQty,
} from '@/lib/domains/inventory/negativeStockReconcile';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export type LotTx = Prisma.TransactionClient;

export class LotAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LotAllocationError';
  }
}

export { SYNTHETIC_EXPIRATION };

export async function lockProductInventory(
  tx: LotTx,
  productId: string,
  location?: InventoryLocation
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
  if (location) {
    await tx.$queryRaw`
      SELECT id FROM inventory_lots
      WHERE product_id = ${productId} AND location = ${location}::"InventoryLocation"
      FOR UPDATE
    `;
  } else {
    await tx.$queryRaw`SELECT id FROM inventory_lots WHERE product_id = ${productId} FOR UPDATE`;
  }
}

/** Ledger on-hand at a location. Callers must not have written the outflow being planned. */
export async function readLocationOnHand(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  storeScope?: OperationalStoreScope
): Promise<number> {
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await tx.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        ...(storeFilter ? [storeFilter] : []),
        {
          productId,
          OR: [
            { toLocation: location, qtyChange: { gt: 0 } },
            { fromLocation: location, qtyChange: { lt: 0 } },
          ],
        },
      ],
    },
    _sum: { qtyChange: true },
  });
  return Number((aggregation._sum.qtyChange ?? 0).toFixed(4));
}

async function openLotQty(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  storeScope?: OperationalStoreScope
): Promise<number> {
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await tx.inventoryLot.aggregate({
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        { productId, location, qtyRemaining: { gt: 0 } },
      ],
    },
    _sum: { qtyRemaining: true },
  });
  return Number((aggregation._sum.qtyRemaining ?? 0).toFixed(4));
}

/** Ledger on-hand + open lot qty at a location (inside a tx). */
async function readLocationStockSnapshot(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  storeScope?: OperationalStoreScope
): Promise<{ onHand: number; lotQty: number }> {
  if (storeScope?.multiStore) {
    const [onHand, lotQty] = await Promise.all([
      readLocationOnHand(tx, productId, location, storeScope),
      openLotQty(tx, productId, location, storeScope),
    ]);
    return { onHand, lotQty };
  }
  const rows = await tx.$queryRaw<Array<{ onHand: number; lotQty: number }>>`
    SELECT
      COALESCE((
        SELECT SUM(t."Qty_Change")::float8
        FROM "Inventory_Transactions" t
        WHERE t."Product_ID" = ${productId}
          AND (
            t."Reference_ID" IS NULL
            OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`}
          )
          AND (
            (t."To_Location" = ${location}::"InventoryLocation" AND t."Qty_Change" > 0)
            OR (t."From_Location" = ${location}::"InventoryLocation" AND t."Qty_Change" < 0)
          )
      ), 0) AS "onHand",
      COALESCE((
        SELECT SUM(l.qty_remaining)::float8
        FROM inventory_lots l
        WHERE l.product_id = ${productId}
          AND l.location = ${location}::"InventoryLocation"
          AND l.qty_remaining > 0
      ), 0) AS "lotQty"
  `;
  const row = rows[0];
  return {
    onHand: Number(row?.onHand ?? 0),
    lotQty: Number(row?.lotQty ?? 0),
  };
}

async function catalogUnitCost(tx: LotTx, productId: string): Promise<number> {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { standardCost: true },
  });
  return product?.standardCost ?? 0;
}

/**
 * Make open lot quantity match ledger on-hand at one location.
 * A surplus (missed sales or adjustments) is dropped oldest-first.
 * A shortage is one synthetic lot for the full gap, not only the next sale.
 */
export async function alignLotsToLedger(
  tx: LotTx,
  input: {
    productId: string;
    location: InventoryLocation;
    unitCost?: number;
    receiveReferenceId?: string;
    receiveTransactionId?: string | null;
    /** Caller already row-locked this product (e.g. consumeLotsFifo). */
    skipLock?: boolean;
    storeScope?: OperationalStoreScope;
    /** Stamp synthetic backfill lots when store-scoped alignment runs. */
    backfillStoreId?: string | null;
    now?: Date;
  }
): Promise<void> {
  const now = input.now ?? new Date();
  if (!input.skipLock) {
    await lockProductInventory(tx, input.productId, input.location);
  }
  const target = Math.max(
    0,
    await readLocationOnHand(tx, input.productId, input.location, input.storeScope)
  );
  const covered = await openLotQty(tx, input.productId, input.location, input.storeScope);
  const gap = Number((target - covered).toFixed(4));
  if (Math.abs(gap) <= 0.0001) return;

  if (gap > 0) {
    const unitCost = input.unitCost ?? (await catalogUnitCost(tx, input.productId));
    const backfillStoreId =
      input.backfillStoreId !== undefined
        ? input.backfillStoreId
        : (await storeIdForWrite()) ?? undefined;
    await tx.inventoryLot.create({
      data: {
        storeId: backfillStoreId ?? undefined,
        productId: input.productId,
        location: input.location,
        qtyRemaining: gap,
        unitCostAtTime: Number(Math.max(0, unitCost).toFixed(4)),
        expirationDate: SYNTHETIC_EXPIRATION,
        receiveReferenceId: input.receiveReferenceId ?? 'LOT-BACKFILL',
        receiveTransactionId: input.receiveTransactionId ?? null,
      },
    });
    return;
  }

  let extra = Math.abs(gap);
  const alignStoreFilter = operationalStoreWhere(input.storeScope);
  const lots = await tx.inventoryLot.findMany({
    where: {
      AND: [
        ...(alignStoreFilter ? [alignStoreFilter] : []),
        {
          productId: input.productId,
          location: input.location,
          qtyRemaining: { gt: 0 },
        },
      ],
    },
    orderBy: OPEN_LOT_DB_ORDER,
  });
  const rotationMode = await readProductRotationMode(tx, input.productId);
  const nonExpired = lots.filter((lot) => !isLotExpired(lot, now));
  const orderedLots = sortLotsForRotation(nonExpired, rotationMode);
  for (const lot of orderedLots) {
    if (extra <= 0.0001) break;
    const take = Number(Math.min(lot.qtyRemaining, extra).toFixed(4));
    if (!(take > 0)) continue;
    const updated = await tx.inventoryLot.updateMany({
      where: { id: lot.id, qtyRemaining: { gte: take } },
      data: { qtyRemaining: { decrement: take } },
    });
    if (updated.count !== 1) {
      throw new LotAllocationError(
        `Lot balance changed during alignment at ${input.location.replace(/_/g, ' ')}.`
      );
    }
    extra = Number((extra - take).toFixed(4));
  }
}

export async function createLotOnReceive(
  tx: LotTx,
  input: {
    productId: string;
    location: InventoryLocation;
    qty: number;
    unitCostAtTime: number;
    expirationDate?: Date | null;
    receivedAt?: Date | null;
    receiveReferenceId?: string | null;
    receiveTransactionId?: string | null;
    skipLock?: boolean;
    priorOnHand?: number;
    storeId?: string | null;
    department?: Department | null;
  }
) {
  const qty = Number(Math.abs(input.qty).toFixed(4));
  if (!(qty > 0)) {
    throw new LotAllocationError('Lot quantity must be greater than zero.');
  }
  if (!input.skipLock) {
    await lockProductInventory(tx, input.productId, input.location);
  }
  const qtyRemaining =
    typeof input.priorOnHand === 'number'
      ? reconcileArrivingLotQty({ qtyArriving: qty, priorOnHand: input.priorOnHand }).qtyRemaining
      : qty;
  return tx.inventoryLot.create({
    data: {
      storeId:
        input.storeId !== undefined ? input.storeId : ((await storeIdForWrite()) ?? undefined),
      productId: input.productId,
      location: input.location,
      qtyRemaining,
      unitCostAtTime: Number(input.unitCostAtTime.toFixed(4)),
      expirationDate: input.expirationDate ?? null,
      ...(input.receivedAt ? { receivedAt: input.receivedAt } : {}),
      receiveReferenceId: input.receiveReferenceId ?? null,
      receiveTransactionId: input.receiveTransactionId ?? null,
      ...(input.department !== undefined ? { department: input.department } : {}),
    },
  });
}

export type OpenLotRow = {
  id: string;
  productId: string;
  location: InventoryLocation;
  qtyRemaining: number;
  unitCostAtTime: number;
  expirationDate: Date | null;
  receivedAt: Date;
  department?: Department | null;
};

export function openLotKey(productId: string, location: InventoryLocation): string {
  return `${productId}:${location}`;
}

/** Counts inventoryLot.findMany calls inside FIFO consume and its prefetch. */
let fifoOpenLotReads = 0;

export function resetFifoOpenLotReads(): void {
  fifoOpenLotReads = 0;
}

export function fifoOpenLotReadCount(): number {
  return fifoOpenLotReads;
}

const OPEN_LOT_DB_ORDER = [{ expirationDate: 'asc' as const }, { receivedAt: 'asc' as const }];

function departmentDefaultsFromRow(row: {
  defaultRotationMode: string | null;
  defaultShelfLifeDays: number | null;
  defaultPullDays: number | null;
}): DepartmentShelfLifeDefaults {
  return {
    defaultRotationMode: row.defaultRotationMode
      ? normalizeRotationMode(row.defaultRotationMode)
      : null,
    defaultShelfLifeDays: row.defaultShelfLifeDays,
    defaultPullDays: row.defaultPullDays,
  };
}

export type ProductDepartmentKey = {
  departmentId: string | null;
  department: Department;
};

export async function loadDepartmentDefaultsLookup(
  tx: LotTx,
  products: ReadonlyArray<ProductDepartmentKey>
): Promise<{
  byId: Map<string, DepartmentShelfLifeDefaults>;
  byCode: Map<string, DepartmentShelfLifeDefaults>;
}> {
  const ids = [
    ...new Set(
      products.map((row) => row.departmentId).filter((id): id is string => Boolean(id))
    ),
  ];
  const codes = [
    ...new Set(
      products
        .filter((row) => !row.departmentId)
        .map((row) => canonicalDepartmentCode(row.department))
    ),
  ];
  const or: Prisma.DepartmentRefWhereInput[] = [];
  if (ids.length > 0) or.push({ id: { in: ids } });
  if (codes.length > 0) or.push({ code: { in: codes } });
  if (or.length === 0) {
    return { byId: new Map(), byCode: new Map() };
  }
  const rows = await tx.departmentRef.findMany({
    where: { OR: or },
    select: {
      id: true,
      code: true,
      defaultRotationMode: true,
      defaultShelfLifeDays: true,
      defaultPullDays: true,
    },
  });
  const byId = new Map<string, DepartmentShelfLifeDefaults>();
  const byCode = new Map<string, DepartmentShelfLifeDefaults>();
  for (const row of rows) {
    const defaults = departmentDefaultsFromRow(row);
    byId.set(row.id, defaults);
    byCode.set(row.code, defaults);
  }
  return { byId, byCode };
}

export function departmentDefaultsForProduct(
  product: ProductDepartmentKey,
  lookup: {
    byId: Map<string, DepartmentShelfLifeDefaults>;
    byCode: Map<string, DepartmentShelfLifeDefaults>;
  }
): DepartmentShelfLifeDefaults | null {
  if (product.departmentId) {
    return lookup.byId.get(product.departmentId) ?? null;
  }
  return lookup.byCode.get(canonicalDepartmentCode(product.department)) ?? null;
}

async function loadHasDatedOpenLotByProduct(
  tx: LotTx,
  productIds: ReadonlyArray<string>
): Promise<Map<string, boolean>> {
  const unique = [...new Set(productIds)];
  const flags = new Map<string, boolean>();
  if (unique.length === 0) return flags;
  const rows = await tx.inventoryLot.findMany({
    where: {
      productId: { in: unique },
      qtyRemaining: { gt: 0 },
      expirationDate: { not: null },
    },
    select: { productId: true, expirationDate: true },
  });
  for (const row of rows) {
    if (row.expirationDate && !isSyntheticExpiration(row.expirationDate)) {
      flags.set(row.productId, true);
    }
  }
  return flags;
}

async function readProductRotationMode(tx: LotTx, productId: string): Promise<RotationMode> {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: {
      rotationMode: true,
      rotationModeSetAt: true,
      shelfLifeDays: true,
      shelfLifeSetAt: true,
      departmentId: true,
      department: true,
    },
  });
  if (!product) return 'FRESHNESS_WINDOW';
  const lookup = await loadDepartmentDefaultsLookup(tx, [product]);
  const deptDefaults = departmentDefaultsForProduct(product, lookup);
  const datedFlags = await loadHasDatedOpenLotByProduct(tx, [productId]);
  return effectiveRotationModeForLots({
    rotationMode: product.rotationMode,
    rotationModeSetAt: product.rotationModeSetAt,
    shelfLifeDays: product.shelfLifeDays,
    shelfLifeSetAt: product.shelfLifeSetAt,
    department: deptDefaults,
    hasDatedOpenLot: datedFlags.get(productId) === true,
  });
}

async function loadProductRotationModes(
  tx: LotTx,
  productIds: ReadonlyArray<string>
): Promise<Map<string, RotationMode>> {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return new Map();
  const rows = await tx.product.findMany({
    where: { id: { in: unique } },
    select: {
      id: true,
      rotationMode: true,
      rotationModeSetAt: true,
      shelfLifeDays: true,
      shelfLifeSetAt: true,
      departmentId: true,
      department: true,
    },
  });
  const lookup = await loadDepartmentDefaultsLookup(tx, rows);
  const datedFlags = await loadHasDatedOpenLotByProduct(
    tx,
    rows.map((row) => row.id)
  );
  const modes = new Map<string, RotationMode>();
  for (const row of rows) {
    const department = departmentDefaultsForProduct(row, lookup);
    modes.set(
      row.id,
      effectiveRotationModeForLots({
        rotationMode: row.rotationMode,
        rotationModeSetAt: row.rotationModeSetAt,
        shelfLifeDays: row.shelfLifeDays,
        shelfLifeSetAt: row.shelfLifeSetAt,
        department,
        hasDatedOpenLot: datedFlags.get(row.id) === true,
      })
    );
  }
  return modes;
}

/**
 * One open-lot read for every product/location a batch will consume.
 * Buckets stay in FIFO order (expiration, then receivedAt).
 */
export async function prefetchOpenLots(
  tx: LotTx,
  keys: ReadonlyArray<{ productId: string; location: InventoryLocation }>,
  storeScope?: OperationalStoreScope
): Promise<Map<string, OpenLotRow[]>> {
  const buckets = new Map<string, OpenLotRow[]>();
  const unique: Array<{ productId: string; location: InventoryLocation }> = [];
  for (const key of keys) {
    const id = openLotKey(key.productId, key.location);
    if (buckets.has(id)) continue;
    buckets.set(id, []);
    unique.push(key);
  }
  if (unique.length === 0) return buckets;

  fifoOpenLotReads += 1;
  const prefetchStoreFilter = operationalStoreWhere(storeScope);
  const rows = await tx.inventoryLot.findMany({
    where: {
      AND: [
        ...(prefetchStoreFilter ? [prefetchStoreFilter] : []),
        {
          qtyRemaining: { gt: 0 },
          OR: unique.map((key) => ({ productId: key.productId, location: key.location })),
        },
      ],
    },
    orderBy: OPEN_LOT_DB_ORDER,
  });
  for (const row of rows) {
    const bucket = buckets.get(openLotKey(row.productId, row.location));
    if (bucket) bucket.push(row);
  }
  const rotationModes = await loadProductRotationModes(
    tx,
    unique.map((key) => key.productId)
  );
  for (const [key, bucket] of buckets) {
    const productId = key.split(':')[0] ?? '';
    const mode = rotationModes.get(productId) ?? 'FRESHNESS_WINDOW';
    buckets.set(key, sortLotsForRotation(bucket, mode));
  }
  return buckets;
}

/**
 * Consume oldest lots first (expiration, then receivedAt).
 * Aligns lot quantity to ledger on-hand first so a partial lot table cannot
 * block stock that is actually on hand, and so extra layers cannot outlive the ledger.
 */
export type LotAllocation = {
  lotId: string;
  qty: number;
  unitCost: number;
  expirationDate: Date | null;
  receivedAt: Date;
};

export async function consumeLotsFifo(
  tx: LotTx,
  input: {
    productId: string;
    location: InventoryLocation;
    qty: number;
    /**
     * Consume no more than current on-hand and do not throw when the ledger is short.
     * Used by writers that still post a negative ledger row (bundle explode).
     */
    allowShort?: boolean;
    unitCost?: number;
    excludeExpired?: boolean;
    expiredFirst?: boolean;
    now?: Date;
    /** Caller already locked this product at this location. */
    skipLock?: boolean;
    /**
     * Open lots for this product and location, already FIFO ordered.
     * Used when they still match the ledger. Alignment reloads this array in place.
     */
    prefetchedLots?: OpenLotRow[];
    storeScope?: OperationalStoreScope;
    /**
     * When set, only lots for this floor department are consumed:
     * lot.department === department, or lot.department is null and department matches catalog.
     */
    department?: Department;
    catalogDepartment?: Department;
  }
): Promise<LotAllocation[]> {
  const now = input.now ?? new Date();
  let need = Number(Math.abs(input.qty).toFixed(4));
  if (!(need > 0)) return [];

  if (!input.skipLock) {
    await lockProductInventory(tx, input.productId, input.location);
  }
  const snapshot = await readLocationStockSnapshot(
    tx,
    input.productId,
    input.location,
    input.storeScope
  );
  const onHand = Math.max(0, snapshot.onHand);

  const covered = snapshot.lotQty;
  const cached = input.prefetchedLots;
  const consumeStoreFilter = operationalStoreWhere(input.storeScope);
  let lots: OpenLotRow[];
  if (Math.abs(covered - onHand) > 0.0001 || covered + 0.0001 < need) {
    await alignLotsToLedger(tx, {
      productId: input.productId,
      location: input.location,
      unitCost: input.unitCost,
      skipLock: true,
      storeScope: input.storeScope,
      backfillStoreId: input.storeScope?.multiStore ? input.storeScope.storeId : undefined,
      now,
    });
    fifoOpenLotReads += 1;
    const fresh = await tx.inventoryLot.findMany({
      where: {
        AND: [
          ...(consumeStoreFilter ? [consumeStoreFilter] : []),
          {
            productId: input.productId,
            location: input.location,
            qtyRemaining: { gt: 0 },
          },
        ],
      },
      orderBy: OPEN_LOT_DB_ORDER,
    });
    if (cached) {
      cached.splice(0, cached.length, ...fresh);
      lots = cached;
    } else {
      lots = fresh;
    }
  } else if (cached) {
    lots = cached;
  } else {
    fifoOpenLotReads += 1;
    lots = await tx.inventoryLot.findMany({
      where: {
        AND: [
          ...(consumeStoreFilter ? [consumeStoreFilter] : []),
          {
            productId: input.productId,
            location: input.location,
            qtyRemaining: { gt: 0 },
          },
        ],
      },
      orderBy: OPEN_LOT_DB_ORDER,
    });
  }

  const departmentFilter = input.department;
  const catalogDept = input.catalogDepartment;
  const departmentEligible = (lot: OpenLotRow) => {
    if (!departmentFilter) return true;
    const lotDept = lot.department ?? catalogDept;
    if (lotDept == null) return false;
    return lotDept === departmentFilter;
  };
  const baseLots = lots.filter(departmentEligible);
  const eligibleLots = input.excludeExpired
    ? baseLots.filter((lot) => !isLotExpired(lot, now))
    : baseLots;
  const eligibleAvailable = Number(
    eligibleLots.reduce((sum, lot) => sum + lot.qtyRemaining, 0).toFixed(4)
  );

  if (input.allowShort) {
    need = Number(Math.min(need, eligibleAvailable).toFixed(4));
    if (!(need > 0)) return [];
  } else if (need > eligibleAvailable + 0.0001) {
    const short = Number((need - eligibleAvailable).toFixed(4));
    await throwInsufficientLotStock(tx, {
      productId: input.productId,
      location: input.location,
      short,
      excludeExpired: input.excludeExpired === true,
    });
  }

  const rotationMode = await readProductRotationMode(tx, input.productId);
  let sortedEligible = sortLotsForRotation(eligibleLots, rotationMode);
  if (input.expiredFirst && !input.excludeExpired) {
    sortedEligible = prioritizeExpiredLotsFirst(sortedEligible, now);
  }

  let remaining = need;
  const allocations: LotAllocation[] = [];

  for (const lot of sortedEligible) {
    if (remaining <= 0) break;
    const take = Number(Math.min(lot.qtyRemaining, remaining).toFixed(4));
    if (!(take > 0)) continue;
    const updated = await tx.inventoryLot.updateMany({
      where: { id: lot.id, qtyRemaining: { gte: take } },
      data: { qtyRemaining: { decrement: take } },
    });
    if (updated.count !== 1) {
      throw new LotAllocationError(
        `Lot balance changed during allocation at ${input.location.replace(/_/g, ' ')}.`
      );
    }
    allocations.push({
      lotId: lot.id,
      qty: take,
      unitCost: lot.unitCostAtTime,
      expirationDate: lot.expirationDate,
      receivedAt: lot.receivedAt,
    });
    lot.qtyRemaining = Number((lot.qtyRemaining - take).toFixed(4));
    remaining = Number((remaining - take).toFixed(4));
  }

  if (remaining > 0.0001) {
    await throwInsufficientLotStock(tx, {
      productId: input.productId,
      location: input.location,
      short: remaining,
    });
  }

  return allocations;
}

async function throwInsufficientLotStock(
  tx: LotTx,
  input: {
    productId: string;
    location: InventoryLocation;
    short: number;
    excludeExpired?: boolean;
  }
): Promise<never> {
  const elsewhere: LocationOnHand[] = [];
  for (const location of LOT_HOLDING_LOCATIONS) {
    if (location === input.location) continue;
    elsewhere.push({
      location,
      onHand: await readLocationOnHand(tx, input.productId, location),
    });
  }
  const base = formatLotShortfallMessage({
    short: input.short,
    location: input.location,
    elsewhere,
  });
  const message =
    input.excludeExpired === true
      ? `${base} (insufficient non-expired usable stock)`
      : base;
  throw new LotAllocationError(message);
}

/** Move quantity between locations while preserving FIFO cost layers. */
export async function transferLotsFifo(
  tx: LotTx,
  input: {
    productId: string;
    fromLocation: InventoryLocation;
    toLocation: InventoryLocation;
    qty: number;
    receiveReferenceId?: string;
    unitCost?: number;
    excludeExpired?: boolean;
    destinationDepartment?: Department | null;
    /** Department slice to consume on the from location (retail floor rows). */
    fromDepartment?: Department;
    catalogDepartment?: Department;
  }
): Promise<LotAllocation[]> {
  const allocations = await consumeLotsFifo(tx, {
    productId: input.productId,
    location: input.fromLocation,
    qty: input.qty,
    unitCost: input.unitCost,
    excludeExpired: input.excludeExpired,
    ...(input.fromDepartment
      ? {
          department: input.fromDepartment,
          catalogDepartment: input.catalogDepartment,
        }
      : {}),
  });

  await lockProductInventory(tx, input.productId, input.toLocation);
  const priorToOnHand = await readLocationOnHand(tx, input.productId, input.toLocation);
  const planned = planTransferLotReconciliation({ allocations, priorToOnHand });
  for (const alloc of planned) {
    await createLotOnReceive(tx, {
      productId: input.productId,
      location: input.toLocation,
      qty: alloc.qty,
      priorOnHand: alloc.absorbed > 0 ? -alloc.absorbed : 0,
      unitCostAtTime: alloc.unitCost,
      expirationDate: alloc.expirationDate,
      receivedAt: alloc.receivedAt,
      receiveReferenceId: input.receiveReferenceId ?? `XFER-${alloc.lotId.slice(0, 8)}`,
      skipLock: true,
      ...(input.destinationDepartment !== undefined
        ? { department: input.destinationDepartment }
        : {}),
    });
  }
  return allocations;
}
