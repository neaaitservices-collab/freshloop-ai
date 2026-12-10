import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import { unitCostVariancePct } from '@/lib/domains/receiving/receiveUnitMath';
import { getPriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';
import type { LotTx } from '@/lib/domains/inventory/lots';

type ReceiptPost = ReceivingLogPostInput & { productId?: string };

function isAutoPriceChangeUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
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
  for (const row of rows) {
    const pack = row.casePackSize && row.casePackSize > 0 ? row.casePackSize : 1;
  const fromCase =
      row.receiveCaseCost != null && row.receiveCaseCost > 0
        ? row.receiveCaseCost / pack
        : row.standardCost != null && row.standardCost > 0
          ? row.standardCost
          : null;
    if (fromCase != null) out.set(row.id, Number(fromCase.toFixed(4)));
  }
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
}): Promise<void> {
  const threshold = await getPriceChangeThresholdPct();
  for (const post of input.posts) {
    const productId = post.productId?.trim();
    if (!productId || !(post.caseCost >= 0)) continue;
    const newCost = input.packUnitCost(post);
    const oldCost = input.costBefore.get(productId);
    if (oldCost == null) continue;
    const variance = unitCostVariancePct(newCost, oldCost);
    if (variance === null || variance < threshold) continue;
    const savepoint = `record_invoice_price_change_${productId.replace(/-/g, '')}`;
    await input.tx.$executeRawUnsafe(`SAVEPOINT "${savepoint}"`);
    try {
      await input.tx.supplierActivity.create({
        data: {
          supplierId: input.supplierId,
          type: 'PRICE_CHANGE',
          source: 'AUTO',
          productId,
          vendorInvoiceId: input.vendorInvoiceId,
          invoiceRef: input.invoiceRef,
          oldCost,
          newCost,
          actorId: input.actorId,
        },
      });
      await input.tx.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
    } catch (error) {
      if (isAutoPriceChangeUniqueViolation(error)) {
        await input.tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${savepoint}"`);
        continue;
      }
      throw error;
    }
  }
}