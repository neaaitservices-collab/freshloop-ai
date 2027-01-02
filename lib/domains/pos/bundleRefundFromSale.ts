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

const EXPLODE_NOTE_PREFIX = 'Virtual Kitting Explode [';
const RESTORED_NOTE_PREFIX = 'POS bundle refund restored original sale parts';

export type OriginalBundleSaleComponent = {
  productId: string;
  soldQty: number;
  remainingQty: number;
  unitCostAtTime: number;
  retailPrice: number | null;
  standardCost: number | null;
};

export type OriginalBundleSale = {
  saleQty: number;
  saleReferenceId: string;
  components: OriginalBundleSaleComponent[];
};

function saleQtyFromNotes(notes: string | null): number | null {
  if (!notes) return null;
  const match = notes.match(/\(x([0-9]+(?:\.[0-9]+)?)\)\s*$/);
  if (!match?.[1]) return null;
  const qty = Number(match[1]);
  return Number.isFinite(qty) && qty > 0 ? qty : null;
}

function saleLineIdFromKey(referenceId: string): string | null {
  const parts = referenceId.split(':');
  if (parts.length < 7) return null;
  if (parts[parts.length - 1] !== 'sale') return null;
  return parts.slice(5, parts.length - 1).join(':') || null;
}

async function alreadyRestoredQty(input: {
  db: Prisma.TransactionClient;
  productId: string;
  storeId?: string | null;
  soldAt: Date;
}): Promise<number> {
  const rows = await input.db.inventoryTransaction.findMany({
    where: {
      productId: input.productId,
      transactionType: TransactionType.Sale,
      qtyChange: { gt: 0 },
      timestamp: { gte: input.soldAt },
      notes: { startsWith: RESTORED_NOTE_PREFIX },
      ...(input.storeId ? { storeId: input.storeId } : {}),
    },
    select: { qtyChange: true },
  });
  return rows.reduce((sum, row) => sum + row.qtyChange, 0);
}

/** Original POS_Sale explode rows for the refunded Square order, keyed by the sale POS line. */
export async function findOriginalBundleSaleComponents(input: {
  db: Prisma.TransactionClient;
  bundleId: string;
  connectionId: string;
  externalOrderId: string;
  refundExternalLineId: string;
  provider?: string;
  storeId?: string | null;
}): Promise<OriginalBundleSale | null> {
  const bundle = await input.db.bundle.findFirst({
    where: { id: input.bundleId },
    select: { bundleSku: true },
  });
  if (!bundle) return null;

  const imports = await input.db.posSaleImport.findMany({
    where: {
      connectionId: input.connectionId,
      externalOrderId: input.externalOrderId,
    },
    select: { externalLineId: true },
  });
  const saleLineIds = imports
    .map((row) => row.externalLineId)
    .filter((lineId) => !lineId.startsWith('refund:'));
  if (saleLineIds.length === 0) return null;

  const provider = input.provider ?? 'SQUARE';
  const saleKeys = saleLineIds.map((externalLineId) =>
    posConnectorLedgerKey({
      provider,
      connectionId: input.connectionId,
      externalOrderId: input.externalOrderId,
      externalLineId,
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
    orderBy: { timestamp: 'asc' },
  });

  const matching = rows.filter((row) => {
    const notes = row.notes ?? '';
    return Boolean(row.referenceId) && notes.startsWith(`${EXPLODE_NOTE_PREFIX}${bundle.bundleSku}]`);
  });
  if (matching.length === 0) return null;

  const groups = new Map<string, typeof matching>();
  for (const row of matching) {
    const key = row.referenceId;
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  const orderedKeys = [...groups.keys()];
  const lineMatch = orderedKeys.find(
    (key) => saleLineIdFromKey(key) === input.refundExternalLineId
  );
  let saleReferenceId = lineMatch ?? null;
  if (!saleReferenceId) {
    for (const key of orderedKeys) {
      const group = groups.get(key) ?? [];
      const soldAt = group[0]?.timestamp;
      if (!soldAt) continue;
      let remaining = 0;
      for (const row of group) {
        const restored = await alreadyRestoredQty({
          db: input.db,
          productId: row.productId,
          storeId: input.storeId,
          soldAt,
        });
        remaining += Math.max(0, Math.abs(row.qtyChange) - restored);
      }
      if (remaining > 0) {
        saleReferenceId = key;
        break;
      }
    }
  }
  if (!saleReferenceId) saleReferenceId = orderedKeys[0] ?? null;
  if (!saleReferenceId) return null;

  const saleRows = groups.get(saleReferenceId) ?? [];
  const saleQty = saleQtyFromNotes(saleRows[0]?.notes ?? null);
  if (!saleQty || saleRows.length === 0) return null;

  const soldAt = saleRows[0]?.timestamp ?? new Date(0);
  const components: OriginalBundleSaleComponent[] = [];
  for (const row of saleRows) {
    const restored = await alreadyRestoredQty({
      db: input.db,
      productId: row.productId,
      storeId: input.storeId,
      soldAt,
    });
    const remaining = Math.max(0, Number((Math.abs(row.qtyChange) - restored).toFixed(4)));
    components.push({
      productId: row.productId,
      soldQty: Math.abs(row.qtyChange),
      remainingQty: remaining,
      unitCostAtTime: row.unitCostAtTime,
      retailPrice: row.product.retailPrice,
      standardCost: row.product.standardCost,
    });
  }

  return { saleQty, saleReferenceId, components };
}

/** Restore the original sale parts, prorated and capped, at the original unit cost. */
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
  const components = input.original.components
    .map((component) => ({
      ...component,
      qty: Math.min(
        component.remainingQty,
        Number((component.soldQty * fraction).toFixed(4))
      ),
    }))
    .filter((component) => component.qty > 0);
  if (components.length === 0) return;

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
        notes: `${RESTORED_NOTE_PREFIX} (${component.qty} × original cost)`,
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
