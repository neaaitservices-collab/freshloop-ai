import { InventoryLocation, Prisma, TransactionType, type PrismaClient } from '@prisma/client';
import { prisma, prismaErrorCode } from '@/lib/db/prisma';
import { logServerError } from '@/lib/domains/ai/apiError';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { lockProductInventory } from '@/lib/domains/inventory/lots';
import { createPosRefundLot, readPosRefundPriorOnHand } from '@/lib/domains/pos/posRefundLot';
import { isLedgerIdempotencyConflict } from '@/lib/domains/inventory/idempotencyConflict';
import { priceImportedLine } from '@/lib/domains/inventory/saleRevenue';
import { executeBundleSale } from '@/lib/domains/inventory/ledger';
import { allocateBundleRealizedRevenue } from '@/lib/domains/inventory/saleRevenue';
import { recordProductSale, resolveSaleLocation } from '@/lib/domains/inventory/recordSale';
import { movingAverageCostForStore } from '@/lib/domains/inventory/storeMovingAverageCost';
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import { posConnectorLedgerKey } from '@/lib/domains/pos/idempotency';
import type { PosSale } from '@/lib/domains/pos/types';
import { upsertUnmatchedItem } from '@/lib/domains/pos/autoMatch';
import { probePosItemMatchBundleColumn } from '@/lib/domains/pos/posItemMatchBundle';
import {
  BUNDLE_REFUND_FALLBACK_REASON,
  findOriginalBundleSaleComponents,
  logBundleRefundCap,
  logBundleRefundFallback,
  restoreOriginalBundleSaleRefund,
} from '@/lib/domains/pos/bundleRefundFromSale';

export interface PosLinePostFailure {
  externalOrderId: string;
  externalLineId: string;
  message: string;
}

export interface PostPosSalesResult {
  posted: number;
  skippedUnmatched: number;
  alreadyPosted: number;
  refunds: number;
  amountOnlyRefunds: number;
  failed: PosLinePostFailure[];
}

function isPosLedgerKeyConflict(error: unknown): boolean {
  if (isLedgerIdempotencyConflict(error)) return true;
  const message = error instanceof Error ? error.message : '';
  return (
    message.includes('ledgerIdempotencyKey.create') &&
    message.includes('Unique constraint failed')
  );
}

function isPosSaleImportUniqueConflict(error: unknown): boolean {
  if (prismaErrorCode(error) !== 'P2002') return false;
  if (typeof error !== 'object' || error === null || !('meta' in error)) return false;
  const meta = error.meta as Record<string, unknown> | undefined;
  return (
    meta?.modelName === 'PosSaleImport' ||
    String(meta?.target ?? '').includes('pos_sale_imports')
  );
}

async function recordPosRefund(input: {
  productId: string;
  quantity: number;
  lineRevenue: number;
  staffId: string;
  soldAt: Date;
  referenceId: string;
  idempotencyKey: string;
  db: Prisma.TransactionClient;
  storeId?: string | null;
  skipIdempotencyClaim?: boolean;
}): Promise<'posted' | 'duplicate'> {
  const qty = Math.abs(input.quantity);
  const product = await input.db.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new Error('Product not found.');
  const location = resolveSaleLocation(product, 'floor');
  const priced = priceImportedLine(qty, -Math.abs(input.lineRevenue));

  if (!input.skipIdempotencyClaim) {
    try {
      await input.db.ledgerIdempotencyKey.create({ data: { key: input.idempotencyKey } });
    } catch (error) {
      if (isLedgerIdempotencyConflict(error)) return 'duplicate';
      throw error;
    }
  }

  await lockProductInventory(input.db, product.id);
  const priorOnHand = await readPosRefundPriorOnHand({
    db: input.db,
    productId: product.id,
    location,
    storeId: input.storeId,
  });
  const refundWriteCtx = await resolveOperationalWriteStoreContext(input.storeId);
  const unitCostAtTime = await movingAverageCostForStore(
    product.id,
    refundWriteCtx.storeScope,
    input.db
  );
  const refundRow = await input.db.inventoryTransaction.create({
    data: {
      storeId: input.storeId !== undefined ? (input.storeId ?? undefined) : undefined,
      productId: product.id,
      staffId: input.staffId,
      qtyChange: qty,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Customer_Out,
      toLocation: location,
      unitCostAtTime,
      realizedUnitPrice: priced.realizedUnitPrice,
      realizedLineRevenue: priced.realizedLineRevenue,
      referenceId: input.referenceId,
      timestamp: input.soldAt,
      notes: `POS refund (${qty} × $${Math.abs(priced.unitPrice).toFixed(2)})`,
    },
  });
  await createPosRefundLot({
    db: input.db,
    productId: product.id,
    location,
    qty,
    storeId: input.storeId,
    receiveReferenceId: input.referenceId,
    receiveTransactionId: refundRow.id,
    priorOnHand,
    unitCostAtTime,
  });
  return 'posted';
}

/**
 * Restore every bundle component (component qty × refunded bundle qty) to the
 * refund store. The caller claims the same per-line refund key product refunds use.
 */
async function recordPosBundleRefund(input: {
  bundleId: string;
  quantity: number;
  lineRevenue: number;
  staffId: string;
  soldAt: Date;
  referenceId: string;
  idempotencyKey: string;
  db: Prisma.TransactionClient;
  storeId?: string | null;
  connectionId: string;
  externalOrderId: string;
  externalLineId: string;
  sourceOrderId?: string | null;
  sourceLineUid?: string | null;
}): Promise<'posted' | 'duplicate'> {
  try {
    await input.db.ledgerIdempotencyKey.create({ data: { key: input.idempotencyKey } });
  } catch (error) {
    if (isLedgerIdempotencyConflict(error)) return 'duplicate';
    throw error;
  }

  const qtySold = Math.abs(input.quantity);
  const original = await findOriginalBundleSaleComponents({
    db: input.db,
    bundleId: input.bundleId,
    connectionId: input.connectionId,
    externalOrderId: input.externalOrderId,
    sourceOrderId: input.sourceOrderId,
    sourceLineUid: input.sourceLineUid,
    storeId: input.storeId,
  });
  if (original) {
    const restored = await restoreOriginalBundleSaleRefund({
      db: input.db,
      original,
      refundQty: qtySold,
      lineRevenue: input.lineRevenue,
      staffId: input.staffId,
      soldAt: input.soldAt,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      storeId: input.storeId,
    });
    if (restored.capped) {
      logBundleRefundCap({
        bundleId: input.bundleId,
        referenceId: input.referenceId,
        storeId: input.storeId,
      });
    }
    return 'posted';
  }

  logBundleRefundFallback({
    bundleId: input.bundleId,
    referenceId: input.referenceId,
    storeId: input.storeId,
  });

  const bundle = await input.db.bundle.findFirst({
    where: { id: input.bundleId },
    select: {
      id: true,
      items: {
        select: {
          productId: true,
          quantity: true,
          product: { select: { retailPrice: true, standardCost: true } },
        },
      },
    },
  });
  if (!bundle || bundle.items.length === 0) {
    throw new Error('Bundle not found.');
  }

  const components = bundle.items.map((item) => ({
    productId: item.productId,
    qty: Number((item.quantity * qtySold).toFixed(4)),
    retailPrice: item.product.retailPrice,
    standardCost: item.product.standardCost,
  }));
  const shares = allocateBundleRealizedRevenue({
    bundlePrice: Math.abs(input.lineRevenue),
    quantitySold: 1,
    components,
  });

  for (const [index, component] of components.entries()) {
    const share = shares[index];
    if (!share) throw new Error('Bundle refund revenue allocation did not match component lines.');
    await recordPosRefund({
      productId: component.productId,
      quantity: component.qty,
      lineRevenue: share.realizedLineRevenue,
      staffId: input.staffId,
      soldAt: input.soldAt,
      referenceId: input.referenceId,
      idempotencyKey: `${input.idempotencyKey}:component:${component.productId}`,
      db: input.db,
      storeId: input.storeId,
      skipIdempotencyClaim: true,
    });
    await input.db.inventoryTransaction.updateMany({
      where: {
        productId: component.productId,
        referenceId: input.referenceId,
        notes: { startsWith: 'POS refund' },
      },
      data: {
        notes: `POS refund (${component.qty} × fallback). ${BUNDLE_REFUND_FALLBACK_REASON}`,
      },
    });
  }
  return 'posted';
}

async function recordPosAmountOnlyRefund(input: {
  staffId: string;
  soldAt: Date;
  referenceId: string;
  idempotencyKey: string;
  lineRevenue: number;
  db: Prisma.TransactionClient;
}): Promise<'posted' | 'duplicate'> {
  try {
    await input.db.ledgerIdempotencyKey.create({ data: { key: input.idempotencyKey } });
  } catch (error) {
    if (isLedgerIdempotencyConflict(error)) return 'duplicate';
    throw error;
  }

  logServerError(
    'pos.square.amountOnlyRefund',
    new Error('Amount-only Square return recorded without inventory reversal.'),
    {
      referenceId: input.referenceId,
      lineRevenueCad: input.lineRevenue,
    }
  );
  return 'posted';
}

export function netRecognizedRevenue(
  lines: { qtyChange: number; transactionType: string; realizedLineRevenue: number | null }[]
): number {
  let cents = 0;
  for (const line of lines) {
    if (line.transactionType !== 'Sale' && line.transactionType !== 'POS_Sale') continue;
    if (typeof line.realizedLineRevenue !== 'number' || !Number.isFinite(line.realizedLineRevenue)) {
      continue;
    }
    cents += Math.round(line.realizedLineRevenue * 100);
  }
  return Number((cents / 100).toFixed(2));
}

type LineOutcome = 'posted' | 'refund' | 'amount_only' | 'duplicate' | 'unmatched';

async function postOnePosLine(
  db: PrismaClient,
  input: {
    connectionId: string;
    provider: 'SQUARE';
    storeId: string;
    staffId: string;
    sale: PosSale;
    allowNegativeStock?: boolean;
    bundleColumnAvailable: boolean;
  }
): Promise<LineOutcome> {
  const { sale } = input;

  const ledgerKey = posConnectorLedgerKey({
    provider: input.provider,
    connectionId: input.connectionId,
    externalOrderId: sale.externalOrderId,
    externalLineId: sale.externalLineId,
    isRefund: sale.isRefund,
  });

  if (sale.isRefund && sale.amountOnlyRefund) {
    return db.$transaction(async (tx) => {
      const existingImport = await tx.posSaleImport.findUnique({
        where: {
          connectionId_externalOrderId_externalLineId: {
            connectionId: input.connectionId,
            externalOrderId: sale.externalOrderId,
            externalLineId: sale.externalLineId,
          },
        },
      });
      if (existingImport) return 'duplicate';

      const result = await recordPosAmountOnlyRefund({
        staffId: input.staffId,
        soldAt: sale.soldAt,
        referenceId: ledgerKey,
        idempotencyKey: ledgerKey,
        lineRevenue: sale.lineRevenueCad,
        db: tx,
      });
      if (result === 'duplicate') return 'duplicate';
      try {
        await tx.posSaleImport.create({
          data: {
            connectionId: input.connectionId,
            externalOrderId: sale.externalOrderId,
            externalLineId: sale.externalLineId,
            postedAt: sale.soldAt,
          },
        });
      } catch (error) {
        if (isPosSaleImportUniqueConflict(error)) return 'duplicate';
        throw error;
      }
      return 'amount_only';
    });
  }

  if (!sale.productId && !sale.bundleId) {
    await db.$transaction(async (tx) => {
      await upsertUnmatchedItem(tx, {
        connectionId: input.connectionId,
        externalItemId: sale.externalItemId,
        name: sale.externalItemName ?? sale.externalItemId,
        sku: null,
        productId: null,
        bundleColumnAvailable: input.bundleColumnAvailable,
      });
    });
    return 'unmatched';
  }

  return db.$transaction(async (tx) => {
    const existingImport = await tx.posSaleImport.findUnique({
      where: {
        connectionId_externalOrderId_externalLineId: {
          connectionId: input.connectionId,
          externalOrderId: sale.externalOrderId,
          externalLineId: sale.externalLineId,
        },
      },
    });
    if (existingImport) return 'duplicate';

    if (sale.isRefund) {
      const result = sale.bundleId
        ? await recordPosBundleRefund({
            bundleId: sale.bundleId,
            quantity: sale.quantity,
            lineRevenue: sale.lineRevenueCad,
            staffId: input.staffId,
            soldAt: sale.soldAt,
            referenceId: ledgerKey,
            idempotencyKey: ledgerKey,
            db: tx,
            storeId: input.storeId,
            connectionId: input.connectionId,
            externalOrderId: sale.externalOrderId,
            externalLineId: sale.externalLineId,
            sourceOrderId: sale.sourceOrderId,
            sourceLineUid: sale.sourceLineUid,
          })
        : await recordPosRefund({
            productId: sale.productId!,
            quantity: sale.quantity,
            lineRevenue: sale.lineRevenueCad,
            staffId: input.staffId,
            soldAt: sale.soldAt,
            referenceId: ledgerKey,
            idempotencyKey: ledgerKey,
            db: tx,
            storeId: input.storeId,
          });
      if (result === 'duplicate') return 'duplicate';
      try {
        await tx.posSaleImport.create({
          data: {
            connectionId: input.connectionId,
            externalOrderId: sale.externalOrderId,
            externalLineId: sale.externalLineId,
            postedAt: sale.soldAt,
          },
        });
      } catch (error) {
        if (isPosSaleImportUniqueConflict(error)) return 'duplicate';
        throw error;
      }
      return 'refund';
    }

    if (sale.bundleId) {
      // Square product lines allow negative stock; bundle lines use the same flag
      // so a short component is posted instead of dropping the Square line.
      try {
        const recorded = await executeBundleSale(sale.bundleId, ledgerKey, {
          quantitySold: sale.quantity,
          staffId: input.staffId,
          soldAt: sale.soldAt,
          chargedRevenue: sale.lineRevenueCad,
          externalLogId: ledgerKey,
          idempotencyKey: ledgerKey,
          allowNegativeStock: input.allowNegativeStock,
          storeId: input.storeId,
          db: tx,
        });
        if (recorded.idempotent) return 'duplicate';
      } catch (error) {
        if (isPosLedgerKeyConflict(error)) return 'duplicate';
        throw error;
      }
      try {
        await tx.posSaleImport.create({
          data: {
            connectionId: input.connectionId,
            externalOrderId: sale.externalOrderId,
            externalLineId: sale.externalLineId,
            postedAt: sale.soldAt,
          },
        });
      } catch (error) {
        if (isPosSaleImportUniqueConflict(error)) return 'duplicate';
        throw error;
      }
      return 'posted';
    }

    const recorded = await recordProductSale({
      productId: sale.productId!,
      quantity: sale.quantity,
      staffId: input.staffId,
      lineRevenue: sale.lineRevenueCad,
      soldAt: sale.soldAt,
      referenceId: ledgerKey,
      idempotencyKey: ledgerKey,
      allowNegativeStock: input.allowNegativeStock,
      storeId: input.storeId,
      db: tx,
    });
    if (recorded.idempotent) return 'duplicate';
    try {
      await tx.posSaleImport.create({
        data: {
          connectionId: input.connectionId,
          externalOrderId: sale.externalOrderId,
          externalLineId: sale.externalLineId,
          postedAt: sale.soldAt,
        },
      });
    } catch (error) {
      if (isPosSaleImportUniqueConflict(error)) return 'duplicate';
      throw error;
    }
    return 'posted';
  });
}

/** Post matched connector sales through recordProductSale; refunds reverse stock and revenue. */
export async function postPosSales(input: {
  connectionId: string;
  provider: 'SQUARE';
  storeId: string;
  staffId: string;
  sales: PosSale[];
  allowNegativeStock?: boolean;
  db?: PrismaClient;
}): Promise<PostPosSalesResult> {
  const client = input.db ?? prisma;
  const bundleColumnAvailable = await probePosItemMatchBundleColumn();
  let posted = 0;
  let alreadyPosted = 0;
  let skippedUnmatched = 0;
  let refunds = 0;
  let amountOnlyRefunds = 0;
  const failed: PosLinePostFailure[] = [];

  for (const sale of input.sales) {
    try {
      const outcome = await postOnePosLine(client, {
        connectionId: input.connectionId,
        provider: input.provider,
        storeId: input.storeId,
        staffId: input.staffId,
        sale,
        allowNegativeStock: input.allowNegativeStock,
        bundleColumnAvailable,
      });
      if (outcome === 'duplicate') alreadyPosted += 1;
      else if (outcome === 'refund') refunds += 1;
      else if (outcome === 'amount_only') amountOnlyRefunds += 1;
      else if (outcome === 'unmatched') skippedUnmatched += 1;
      else posted += 1;
    } catch (error) {
      if (isPosSaleImportUniqueConflict(error)) {
        alreadyPosted += 1;
        continue;
      }
      const message = error instanceof Error ? error.message : 'This line was not posted.';
      logServerError('postPosSales.line', error, {
        connectionId: input.connectionId,
        externalOrderId: sale.externalOrderId,
        externalLineId: sale.externalLineId,
        isRefund: sale.isRefund,
      });
      failed.push({
        externalOrderId: sale.externalOrderId,
        externalLineId: sale.externalLineId,
        message,
      });
    }
  }

  if (posted > 0 || refunds > 0) invalidateInventoryCaches();

  return { posted, skippedUnmatched, alreadyPosted, refunds, amountOnlyRefunds, failed };
}