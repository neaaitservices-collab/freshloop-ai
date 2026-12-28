import { InventoryLocation, Prisma, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { readScopedLocationOnHand, resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { consumeLotsFifo, lockProductInventory } from '@/lib/domains/inventory/lots';
import {
  recordLotConsumptions,
  resolveConsumedUnitCostForStore,
} from '@/lib/domains/inventory/lotConsumptionLog';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import { planNegativeSaleLotConsumption } from '@/lib/domains/inventory/negativeStockReconcile';
import { isLedgerIdempotencyConflict } from '@/lib/domains/inventory/idempotencyConflict';
import { priceImportedLine, priceProductSale } from '@/lib/domains/inventory/saleRevenue';
import { claimProductSaleReplay } from '@/lib/domains/inventory/saleIdempotency';

export type SaleLocation = 'floor' | 'deli';

const LOC: Record<SaleLocation, InventoryLocation> = {
  floor: InventoryLocation.Retail_Floor,
  deli: InventoryLocation.Deli_Grab_N_Go,
};

export function resolveSaleLocation(
  product: { isManufactured: boolean },
  location?: SaleLocation
): InventoryLocation {
  return LOC[location ?? (product.isManufactured ? 'deli' : 'floor')];
}

export interface RecordSaleResult {
  transactionId: string;
  productId: string;
  productName: string;
  quantitySold: number;
  unitPrice: number;
  grossRevenue: number;
  location: InventoryLocation;
  idempotent?: boolean;
}

/**
 * POS / floor sale — negative qty on ledger for waste KPI denominator (gross sales).
 * Lot consumption and the ledger row commit together.
 */
export async function recordProductSale(input: {
  productId: string;
  quantity: number;
  staffId: string;
  location?: SaleLocation;
  unitPriceOverride?: number;
  /** Exact line total. Stored on realizedLineRevenue; unit price is total / quantity. */
  lineRevenue?: number;
  /** Ledger timestamp. Omitted sales keep the database default. */
  soldAt?: Date;
  referenceId?: string;
  /** `sale:staff:<clientMutationId>`. Inserted in the same transaction as the sale row. */
  idempotencyKey?: string;
  /** Join a caller-owned transaction (POS webhook batch). Caller invalidates caches after commit. */
  db?: Prisma.TransactionClient;
  /** Allow POS sales to drive ledger on-hand negative when stock has not been received yet. */
  allowNegativeStock?: boolean;
  /** When set, stamps ledger rows instead of storeIdForWrite(). */
  storeId?: string | null;
  /** Optional floor department slice for manual sales. POS omits this. */
  department?: import('@prisma/client').Department;
}): Promise<RecordSaleResult> {
  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Sale quantity must be greater than zero.');
  }
  if (
    input.lineRevenue != null &&
    (!Number.isFinite(input.lineRevenue) || input.lineRevenue < 0)
  ) {
    throw new Error('Sale line revenue must be zero or greater.');
  }
  if (input.soldAt != null && !Number.isFinite(input.soldAt.getTime())) {
    throw new Error('Sale date is not a valid date.');
  }

  const client = input.db ?? prisma;
  const product = await client.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new Error('Product not found.');

  const location = resolveSaleLocation(product, input.location);

  const priced =
    input.lineRevenue == null
      ? priceProductSale({
          quantity: qty,
          unitPriceOverride: input.unitPriceOverride,
          retailPrice: product.retailPrice,
          standardCost: product.standardCost,
          targetMargin: product.targetMargin,
        })
      : priceImportedLine(qty, input.lineRevenue);
  const explicitPrice = input.unitPriceOverride != null || input.lineRevenue != null;

  const referenceId = input.referenceId ?? input.idempotencyKey ?? `SALE-${Date.now()}`;

  const claimReplay = () =>
    claimProductSaleReplay(prisma, {
      referenceId,
      idempotencyKey: input.idempotencyKey,
      productId: product.id,
      quantity: qty,
      location,
      unitPrice: explicitPrice ? priced.unitPrice : null,
    });

  if (!input.db && input.idempotencyKey) {
    const prior = await prisma.ledgerIdempotencyKey.findUnique({
      where: { key: input.idempotencyKey },
    });
    if (prior) return claimReplay();
  }

  const writeCtx = await resolveOperationalWriteStoreContext(input.storeId);

  const writeSale = async (db: Prisma.TransactionClient) => {
    if (input.idempotencyKey) {
      await db.ledgerIdempotencyKey.create({ data: { key: input.idempotencyKey } });
    }
    await lockProductInventory(db, product.id);
    const available = await readScopedLocationOnHand(db, product.id, location, writeCtx.storeScope);
    const salePlan = planNegativeSaleLotConsumption({
      available,
      qty,
      allowNegativeStock: input.allowNegativeStock === true,
    });
    if (!salePlan.canProceed) {
      throw new Error(
        `Insufficient stock at ${location.replace(/_/g, ' ')}: need ${qty}, have ${available}.`
      );
    }
    let allocations: Awaited<ReturnType<typeof consumeLotsFifo>> = [];
    if (salePlan.lotQtyToConsume > 0.0001) {
      allocations = await consumeLotsFifo(db, {
        productId: product.id,
        location,
        qty: salePlan.lotQtyToConsume,
        allowShort: input.allowNegativeStock === true,
        excludeExpired: true,
        skipLock: true,
        storeScope: writeCtx.storeScope,
        ...(input.department
          ? { department: input.department, catalogDepartment: product.department }
          : {}),
      });
    }
    const stampedStoreId =
      input.storeId !== undefined
        ? (input.storeId ?? undefined)
        : ((await storeIdForWrite()) ?? undefined);
    const unitCostAtTime = await resolveConsumedUnitCostForStore(db, {
      productId: product.id,
      allocations,
      storeScope: writeCtx.storeScope,
      fallbackStandardCost: product.standardCost,
    });
    const row = await db.inventoryTransaction.create({
      data: {
        storeId: stampedStoreId,
        productId: product.id,
        staffId: input.staffId.trim() || 'staff-pos',
        qtyChange: -Math.abs(qty),
        transactionType: TransactionType.Sale,
        fromLocation: location,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime,
        realizedUnitPrice: priced.realizedUnitPrice,
        realizedLineRevenue: priced.realizedLineRevenue,
        referenceId,
        ...(input.soldAt ? { timestamp: input.soldAt } : {}),
        notes: `Retail sale (${qty} × $${priced.unitPrice.toFixed(2)})`,
      },
    });
    if (allocations.length > 0) {
      await recordLotConsumptions(db, {
        transactionId: row.id,
        productId: product.id,
        storeId: stampedStoreId ?? null,
        allocations,
      });
    }
    return row;
  };

  let tx: Awaited<ReturnType<typeof writeSale>>;
  try {
    tx = input.db ? await writeSale(input.db) : await prisma.$transaction(writeSale);
  } catch (error) {
    if (input.idempotencyKey && !input.db && isLedgerIdempotencyConflict(error)) {
      return claimReplay();
    }
    throw error;
  }

  if (!input.db) invalidateInventoryCaches();

  return {
    transactionId: tx.id,
    productId: product.id,
    productName: product.name,
    quantitySold: qty,
    unitPrice: priced.unitPrice,
    grossRevenue: priced.grossRevenue,
    location,
    idempotent: false,
  };
}
