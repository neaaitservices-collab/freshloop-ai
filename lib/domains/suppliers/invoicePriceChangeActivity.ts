import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import { unitCostVariancePct } from '@/lib/domains/receiving/receiveUnitMath';
import { getPriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';
import type { LotTx } from '@/lib/domains/inventory/lots';

type ReceiptPost = ReceivingLogPostInput & { productId?: string };

export type PreConfirmCostBaseline = {
  unitCost: number;
  previousPackSize: number;
  hadReceiveCaseCost: boolean;
};

const baselineByCostMap = new WeakMap<Map<string, number>, Map<string, PreConfirmCostBaseline>>();

function isAutoPriceChangeUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

function sellablePack(post: ReceiptPost): number {
  const sellable =
    post.packSize > 0 && post.splitFactor > 0 ? post.packSize / post.splitFactor : 1;
  return sellable > 0 ? sellable : 1;
}

function compareCosts(input: {
  baseline: PreConfirmCostBaseline | undefined;
  oldCost: number;
  newCost: number;
  post: ReceiptPost;
  threshold: number;
}): { skip: boolean; logOld: number; logNew: number } {
  const { baseline, oldCost, newCost, post, threshold } = input;
  let logOld = oldCost;
  let logNew = newCost;

  if (
    baseline &&
    !baseline.hadReceiveCaseCost &&
    baseline.previousPackSize <= 1 &&
    post.caseCost > 0
  ) {
    const incomingPack = sellablePack(post);
    if (incomingPack > 1) {
      const unitVariance = unitCostVariancePct(newCost, oldCost);
      const caseVariance = unitCostVariancePct(post.caseCost, oldCost);
      const caseCloser =
        caseVariance !== null &&
        unitVariance !== null &&
        caseVariance < unitVariance;
      const caseOnScale =
        caseVariance !== null && (caseVariance < threshold || caseCloser);
      if (caseOnScale) {
        logOld = Number((oldCost / incomingPack).toFixed(4));
        logNew = newCost;
        if (caseVariance === null || caseVariance < threshold) {
          return { skip: true, logOld, logNew };
        }
        return { skip: false, logOld, logNew };
      }
    }
  }

  const variance = unitCostVariancePct(newCost, oldCost);
  if (variance === null || variance < threshold) {
    return { skip: true, logOld, logNew };
  }
  return { skip: false, logOld, logNew };
}

export async function loadPreConfirmUnitCosts(
  tx: LotTx,
  productIds: string[]
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, receiveCaseCost: true, casePackSize: true, standardCost: true },
  });
  const out = new Map<string, number>();
  const baselines = new Map<string, PreConfirmCostBaseline>();
  for (const row of rows) {
    const pack = row.casePackSize && row.casePackSize > 0 ? row.casePackSize : 1;
    const hadReceiveCaseCost = row.receiveCaseCost != null && row.receiveCaseCost > 0;
    const fromCase =
      hadReceiveCaseCost
        ? row.receiveCaseCost! / pack
        : row.standardCost != null && row.standardCost > 0
          ? row.standardCost
          : null;
    if (fromCase != null) {
      const unitCost = Number(fromCase.toFixed(4));
      out.set(row.id, unitCost);
      baselines.set(row.id, {
        unitCost,
        previousPackSize: pack,
        hadReceiveCaseCost,
      });
    }
  }
  baselineByCostMap.set(out, baselines);
  return out;
}

export async function recordInvoicePriceChangeActivities(input: {
  tx: LotTx;
  supplierId: string;
  vendorInvoiceId: string | null;
  invoiceRef: string | null;
  actorId: string;
  posts: ReceiptPost[];
  packUnitCost: (post: ReceiptPost) => number;
  costBefore: Map<string, number>;
  priceChangeThresholdPct?: number;
  storeId?: string | null;
}): Promise<void> {
  const threshold = input.priceChangeThresholdPct ?? (await getPriceChangeThresholdPct());
  const baselines = baselineByCostMap.get(input.costBefore) ?? new Map<string, PreConfirmCostBaseline>();
  for (const post of input.posts) {
    const productId = post.productId?.trim();
    if (!productId || !(post.caseCost >= 0)) continue;
    const newCost = input.packUnitCost(post);
    const oldCost = input.costBefore.get(productId);
    if (oldCost == null) continue;
    const baseline = baselines.get(productId);
    const { skip, logOld, logNew } = compareCosts({
      baseline,
      oldCost,
      newCost,
      post,
      threshold,
    });
    if (skip) continue;
    await input.tx.$executeRaw`SAVEPOINT record_invoice_price_change`;
    try {
      await input.tx.supplierActivity.create({
        data: {
          supplierId: input.supplierId,
          type: 'PRICE_CHANGE',
          source: 'AUTO',
          productId,
          vendorInvoiceId: input.vendorInvoiceId,
          invoiceRef: input.invoiceRef,
          oldCost: logOld,
          newCost: logNew,
          actorId: input.actorId,
          ...(input.storeId?.trim() ? { storeId: input.storeId.trim() } : {}),
        },
      });
      await input.tx.$executeRaw`RELEASE SAVEPOINT record_invoice_price_change`;
    } catch (error) {
      if (isAutoPriceChangeUniqueViolation(error)) {
        await input.tx.$executeRaw`ROLLBACK TO SAVEPOINT record_invoice_price_change`;
        continue;
      }
      throw error;
    }
  }
}