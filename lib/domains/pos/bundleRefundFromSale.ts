import { InventoryLocation, TransactionType, type Prisma } from '@prisma/client';
import { logServerError } from '@/lib/domains/ai/apiError';
import { lockProductInventory } from '@/lib/domains/inventory/lots';
import { resolveSaleLocation } from '@/lib/domains/inventory/recordSale';
import {
  allocateBundleRealizedRevenue,
  priceImportedLine,
} from '@/lib/domains/inventory/saleRevenue';
import { posConnectorLedgerKey } from '@/lib/domains/pos/idempotency';
import { createPosRefundLot, readPosRefundPriorOnHand } from '@/lib/domains/pos/posRefundLot';

export const BUNDLE_REFUND_FALLBACK_REASON =
  'Original Square bundle sale rows were not found; refund used the bundle current components.';

export type OriginalBundleSaleComponent = {
  productId: string;
  soldQty: number;
  unitCostAtTime: number;
  retailPrice: number | null;
  standardCost: number | null;
};

export type OriginalBundleSale = {
  saleQty: number;
  saleReferenceId: string;
  components: OriginalBundleSaleComponent[];
};

function parseRefundLedgerKey(referenceId: string): {
  provider: string;
  connectionId: string;
  externalOrderId: string;
} | null {
  const parts = referenceId.split(':');
  if (parts.length < 7) return null;
  if (parts[0] !== 'sale' || parts[1] !== 'pos') return null;
  if (parts[parts.length - 1] !== 'refund') return null;
  const provider = parts[2];
  const connectionId = parts[3];
  const externalOrderId = parts.slice(4, parts.length - 2).join(':');
  if (!provider || !connectionId || !externalOrderId) return null;
  return { provider, connectionId, externalOrderId };
}

function saleQtyFromNotes(notes: string | null): number | null {
  if (!notes) return null;
  const match = notes.match(/\(x([0-9]+(?:\.[0-9]+)?)\)\s*$/);
  if (!match?.[1]) return null;
  const qty = Number(match[1]);
  return Number.isFinite(qty) && qty > 0 ? qty : null;
}

/** Original POS_Sale explode rows for the Square order that this refund belongs to. */
export async function findOriginalBundleSaleComponents(input: {
  db: Prisma.TransactionClient;
  bundleId: string;
  referenceId: string;
  storeId?: string | null;
}): Promise<OriginalBundleSale | null> {
  const parsed = parseRefundLedgerKey(input.referenceId);
  if (!parsed) return null;

  const bundle = await input.db.bundle.findFirst({
    where: { id: input.bundleId },
    select: { bundleSku: true },
  });
  if (!bundle) return null;

  const imports = await input.db.posSaleImport.findMany({
    where: {
      connectionId: parsed.connectionId,
      externalOrderId: parsed.externalOrderId,
    },
    select: { externalLineId: true },
  });
  if (imports.length === 0) return null;

  const saleKeys = imports.map((row) =>
    posConnectorLedgerKey({
      provider: parsed.provider,
      connectionId: parsed.connectionId,
      externalOrderId: parsed.externalOrderId,
      externalLineId: row.externalLineId,
      isRefund: false,
    })
  );

  const rows = await input.db.inventoryTransaction.findMany({
    where: {
      referenceId: { in: saleKeys },
      transactionType: TransactionType.POS_Sale,
      qtyChange: { lt: 0 },
      ...(input.storeId ? { storeId: input.storeId } : {}),
    },
    select: {
      productId: true,
      qtyChange: true,
      unitCostAtTime: true,
      referenceId: true,
      notes: true,
      timestamp: true,
      product: { select: { retailPrice: true, standardCost: true } },
    },
    orderBy: { timestamp: 'desc' },
  });

  const matching = rows.filter(
    (row) =>
      Boolean(row.referenceId) &&
      (row.notes ?? '').includes(`Virtual Kitting Explode [${bundle.bundleSku}]`)
  );
  if (matching.length === 0) return null;

  const saleReferenceId = matching[0]?.referenceId;
  if (!saleReferenceId) return null;
  const saleRows = matching.filter((row) => row.referenceId === saleReferenceId);
  const saleQty = saleQtyFromNotes(saleRows[0]?.notes ?? null);
  if (!saleQty) return null;

  return {
    saleQty,
    saleReferenceId,
    components: saleRows.map((row) => ({
      productId: row.productId,
      soldQty: Math.abs(row.qtyChange),
      unitCostAtTime: row.unitCostAtTime,
      retailPrice: row.product.retailPrice,
      standardCost: row.product.standardCost,
    })),
  };
}

/** Restore the original sale parts, prorated, at the original unit cost. */
export async function restoreOriginalBundleSaleRefund(input: {
  db: Prisma.TransactionClient;
  original: OriginalBundleSale;
  refundQty: number;
  lineRevenue: number;
  staffId: string;
  soldAt: Date;
  referenceId: string;
  idempotencyKey: string;
  storeId?: string | null;
}): Promise<void> {
  const fraction = input.refundQty / input.original.saleQty;
  const components = input.original.components.map((component) => ({
    ...component,
    qty: Number((component.soldQty * fraction).toFixed(4)),
  }));
  const shares = allocateBundleRealizedRevenue({
    bundlePrice: Math.abs(input.lineRevenue),
    quantitySold: 1,
    components: components.map((component) => ({
      qty: component.qty,
      retailPrice: component.retailPrice,
      standardCost: component.standardCost,
    })),
  });

  for (const [index, component] of components.entries()) {
    const share = shares[index];
    if (!share) throw new Error('Bundle refund revenue allocation did not match component lines.');
    const product = await input.db.product.findUnique({
      where: { id: component.productId },
      select: { id: true, isManufactured: true },
    });
    if (!product) throw new Error('Product not found.');
    const location = resolveSaleLocation(product, 'floor');
    const priced = priceImportedLine(component.qty, -Math.abs(share.realizedLineRevenue));
    await lockProductInventory(input.db, product.id);
    const priorOnHand = await readPosRefundPriorOnHand({
      db: input.db,
      productId: product.id,
      location,
      storeId: input.storeId,
    });
    const refundRow = await input.db.inventoryTransaction.create({
      data: {
        storeId: input.storeId !== undefined ? (input.storeId ?? undefined) : undefined,
        productId: product.id,
        staffId: input.staffId,
        qtyChange: component.qty,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Customer_Out,
        toLocation: location,
        unitCostAtTime: component.unitCostAtTime,
        realizedUnitPrice: priced.realizedUnitPrice,
        realizedLineRevenue: priced.realizedLineRevenue,
        referenceId: input.referenceId,
        timestamp: input.soldAt,
        notes: `POS bundle refund restored original sale parts (${component.qty} × original cost)`,
      },
    });
    await createPosRefundLot({
      db: input.db,
      productId: product.id,
      location,
      qty: component.qty,
      storeId: input.storeId,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: refundRow.id,
      priorOnHand,
      unitCostAtTime: component.unitCostAtTime,
    });
  }
}

export function logBundleRefundFallback(input: {
  bundleId: string;
  referenceId: string;
  storeId?: string | null;
}): void {
  logServerError('pos.bundleRefund.fallback', new Error(BUNDLE_REFUND_FALLBACK_REASON), {
    bundleId: input.bundleId,
    referenceId: input.referenceId,
    storeId: input.storeId ?? null,
    reason: BUNDLE_REFUND_FALLBACK_REASON,
  });
}
