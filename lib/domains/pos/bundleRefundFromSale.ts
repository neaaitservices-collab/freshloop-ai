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

export const BUNDLE_REFUND_CAP_REASON =
  'Square bundle refund exceeded the original sold quantity; restore was capped to the remaining original sale parts.';

const EXPLODE_NOTE_PREFIX = 'Virtual Kitting Explode [';
const RESTORED_NOTE_PREFIX = 'POS bundle refund restored original sale parts';
const ORIGINAL_SALE_NOTE_PREFIX = 'originalSale=';

export type OriginalBundleSaleComponent = {
  productId: string;
  soldQty: number;
  remainingQty: number;
  unitCostAtTime: number;
  retailPrice: number | null;
  standardCost: number | null;
};

export type OriginalBundleSaleLine = {
  saleQty: number;
  remainingSaleQty: number;
  saleReferenceId: string;
  saleOrderId: string;
  saleLineUid: string;
  components: OriginalBundleSaleComponent[];
};

export type OriginalBundleSale = {
  saleOrderId: string;
  lines: OriginalBundleSaleLine[];
};

type SaleExplodeRow = {
  productId: string;
  qtyChange: number;
  unitCostAtTime: number;
  referenceId: string | null;
  notes: string | null;
  timestamp: Date;
  product: { retailPrice: number | null; standardCost: number | null };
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

export function originalSaleNoteToken(saleOrderId: string, saleLineUid: string): string {
  return `${ORIGINAL_SALE_NOTE_PREFIX}${saleOrderId}|${saleLineUid};`;
}

function uniqueSorted(ids: string[]): string[] {
  return [...new Set(ids)].sort();
}

async function lockRefundProducts(
  db: Prisma.TransactionClient,
  productIds: string[]
): Promise<void> {
  for (const productId of uniqueSorted(productIds)) {
    await lockProductInventory(db, productId);
  }
}

async function alreadyRestoredQty(input: {
  db: Prisma.TransactionClient;
  productId: string;
  storeId?: string | null;
  saleOrderId: string;
  saleLineUid: string;
}): Promise<number> {
  const token = originalSaleNoteToken(input.saleOrderId, input.saleLineUid);
  const rows = await input.db.inventoryTransaction.findMany({
    where: {
      productId: input.productId,
      transactionType: TransactionType.Sale,
      qtyChange: { gt: 0 },
      notes: { contains: token },
      ...(input.storeId ? { storeId: input.storeId } : {}),
    },
    select: { qtyChange: true },
  });
  return rows.reduce((sum, row) => sum + row.qtyChange, 0);
}

async function loadOriginalBundleSaleLines(input: {
  db: Prisma.TransactionClient;
  bundleId: string;
  connectionId: string;
  lookupOrderId: string;
  sourceLineUid?: string | null;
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
      externalOrderId: input.lookupOrderId,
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
      externalOrderId: input.lookupOrderId,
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

  const groups = new Map<string, SaleExplodeRow[]>();
  for (const row of matching) {
    const key = row.referenceId;
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  const sourceLineUid = input.sourceLineUid?.trim() || null;
  const lines: OriginalBundleSaleLine[] = [];
  for (const [saleReferenceId, saleRows] of groups) {
    const saleLineUid = saleLineIdFromKey(saleReferenceId);
    if (!saleLineUid) continue;
    if (sourceLineUid && saleLineUid !== sourceLineUid) continue;
    const saleQty = saleQtyFromNotes(saleRows[0]?.notes ?? null);
    if (!saleQty || saleRows.length === 0) continue;
    lines.push({
      saleQty,
      remainingSaleQty: saleQty,
      saleReferenceId,
      saleOrderId: input.lookupOrderId,
      saleLineUid,
      components: saleRows.map((row) => ({
        productId: row.productId,
        soldQty: Math.abs(row.qtyChange),
        remainingQty: Math.abs(row.qtyChange),
        unitCostAtTime: row.unitCostAtTime,
        retailPrice: row.product.retailPrice,
        standardCost: row.product.standardCost,
      })),
    });
  }
  if (lines.length === 0) return null;
  return { saleOrderId: input.lookupOrderId, lines };
}

async function applyLinkedRefundCaps(input: {
  db: Prisma.TransactionClient;
  original: OriginalBundleSale;
  storeId?: string | null;
}): Promise<OriginalBundleSale> {
  const lines: OriginalBundleSaleLine[] = [];
  for (const line of input.original.lines) {
    const components: OriginalBundleSaleComponent[] = [];
    let remainingSaleQty = line.saleQty;
    for (const component of line.components) {
      const restored = await alreadyRestoredQty({
        db: input.db,
        productId: component.productId,
        storeId: input.storeId,
        saleOrderId: line.saleOrderId,
        saleLineUid: line.saleLineUid,
      });
      const remainingQty = Math.max(0, Number((component.soldQty - restored).toFixed(4)));
      components.push({ ...component, remainingQty });
      if (component.soldQty > 0) {
        remainingSaleQty = Math.min(
          remainingSaleQty,
          Number(((remainingQty / component.soldQty) * line.saleQty).toFixed(4))
        );
      }
    }
    lines.push({
      ...line,
      remainingSaleQty: Math.max(0, remainingSaleQty),
      components,
    });
  }
  return { saleOrderId: input.original.saleOrderId, lines };
}

/** Original POS_Sale explode rows for the refunded Square order, keyed by the sale POS line. */
export async function findOriginalBundleSaleComponents(input: {
  db: Prisma.TransactionClient;
  bundleId: string;
  connectionId: string;
  externalOrderId: string;
  sourceOrderId?: string | null;
  sourceLineUid?: string | null;
  provider?: string;
  storeId?: string | null;
}): Promise<OriginalBundleSale | null> {
  const lookupOrderId = input.sourceOrderId?.trim() || input.externalOrderId;
  const loaded = await loadOriginalBundleSaleLines({
    db: input.db,
    bundleId: input.bundleId,
    connectionId: input.connectionId,
    lookupOrderId,
    sourceLineUid: input.sourceLineUid,
    provider: input.provider,
    storeId: input.storeId,
  });
  if (!loaded) return null;
  await lockRefundProducts(
    input.db,
    loaded.lines.flatMap((line) => line.components.map((component) => component.productId))
  );
  return applyLinkedRefundCaps({
    db: input.db,
    original: loaded,
    storeId: input.storeId,
  });
}

async function writeBundleRefundRow(input: {
  db: Prisma.TransactionClient;
  productId: string;
  staffId: string;
  qty: number;
  unitCostAtTime: number;
  lineRevenue: number;
  soldAt: Date;
  referenceId: string;
  storeId?: string | null;
  notes: string;
}): Promise<void> {
  const product = await input.db.product.findUnique({
    where: { id: input.productId },
    select: { id: true, isManufactured: true },
  });
  if (!product) throw new Error('Product not found.');
  const location = resolveSaleLocation(product, 'floor');
  const priced = priceImportedLine(input.qty, -Math.abs(input.lineRevenue));
  const priorOnHand =
    input.qty > 0
      ? await readPosRefundPriorOnHand({
          db: input.db,
          productId: product.id,
          location,
          storeId: input.storeId,
        })
      : 0;
  const refundRow = await input.db.inventoryTransaction.create({
    data: {
      storeId: input.storeId !== undefined ? (input.storeId ?? undefined) : undefined,
      productId: product.id,
      staffId: input.staffId,
      qtyChange: input.qty,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Customer_Out,
      toLocation: location,
      unitCostAtTime: input.unitCostAtTime,
      realizedUnitPrice: priced.realizedUnitPrice,
      realizedLineRevenue: priced.realizedLineRevenue,
      referenceId: input.referenceId,
      timestamp: input.soldAt,
      notes: input.notes,
    },
  });
  if (input.qty > 0) {
    await createPosRefundLot({
      db: input.db,
      productId: product.id,
      location,
      qty: input.qty,
      storeId: input.storeId,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: refundRow.id,
      priorOnHand,
      unitCostAtTime: input.unitCostAtTime,
    });
  }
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
}): Promise<{ capped: boolean; restoredAny: boolean }> {
  let remainingRefundQty = input.refundQty;
  const restored: Array<OriginalBundleSaleComponent & { qty: number; saleOrderId: string; saleLineUid: string }> =
    [];

  for (const line of input.original.lines) {
    if (!(remainingRefundQty > 0)) break;
    if (!(line.remainingSaleQty > 0)) continue;
    const takeSaleQty = Math.min(remainingRefundQty, line.remainingSaleQty);
    const fraction = takeSaleQty / line.saleQty;
    for (const component of line.components) {
      const qty = Math.min(
        component.remainingQty,
        Number((component.soldQty * fraction).toFixed(4))
      );
      if (!(qty > 0)) continue;
      restored.push({
        ...component,
        qty,
        saleOrderId: line.saleOrderId,
        saleLineUid: line.saleLineUid,
      });
    }
    remainingRefundQty = Number((remainingRefundQty - takeSaleQty).toFixed(4));
  }

  const capped = remainingRefundQty > 0;
  if (restored.length === 0) {
    const firstLine = input.original.lines[0];
    const anchor = firstLine?.components[0];
    if (!firstLine || !anchor) {
      throw new Error('Original Square bundle sale rows were not found.');
    }
    const token = originalSaleNoteToken(firstLine.saleOrderId, firstLine.saleLineUid);
    await writeBundleRefundRow({
      db: input.db,
      productId: anchor.productId,
      staffId: input.staffId,
      qty: 0,
      unitCostAtTime: anchor.unitCostAtTime,
      lineRevenue: input.lineRevenue,
      soldAt: input.soldAt,
      referenceId: input.referenceId,
      storeId: input.storeId,
      notes: `${RESTORED_NOTE_PREFIX} (0 × original cost) ${token}. ${BUNDLE_REFUND_CAP_REASON}`,
    });
    return { capped: true, restoredAny: false };
  }

  const shares = allocateBundleRealizedRevenue({
    bundlePrice: Math.abs(input.lineRevenue),
    quantitySold: 1,
    components: restored.map((component) => ({
      qty: component.qty,
      retailPrice: component.retailPrice,
      standardCost: component.standardCost,
    })),
  });

  for (const [index, component] of restored.entries()) {
    const share = shares[index];
    if (!share) throw new Error('Bundle refund revenue allocation did not match component lines.');
    const token = originalSaleNoteToken(component.saleOrderId, component.saleLineUid);
    const capNote = capped ? ` ${BUNDLE_REFUND_CAP_REASON}` : '';
    await writeBundleRefundRow({
      db: input.db,
      productId: component.productId,
      staffId: input.staffId,
      qty: component.qty,
      unitCostAtTime: component.unitCostAtTime,
      lineRevenue: share.realizedLineRevenue,
      soldAt: input.soldAt,
      referenceId: input.referenceId,
      storeId: input.storeId,
      notes: `${RESTORED_NOTE_PREFIX} (${component.qty} × original cost) ${token}.${capNote}`,
    });
  }

  return { capped, restoredAny: true };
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

export function logBundleRefundCap(input: {
  bundleId: string;
  referenceId: string;
  storeId?: string | null;
}): void {
  logServerError('pos.bundleRefund.capped', new Error(BUNDLE_REFUND_CAP_REASON), {
    bundleId: input.bundleId,
    referenceId: input.referenceId,
    storeId: input.storeId ?? null,
    reason: BUNDLE_REFUND_CAP_REASON,
  });
}
