import { prisma } from '@/lib/db/prisma';
import {
  isReceivePriceJump,
  signedReceiveCaseCostChangePct,
} from '@/lib/domains/receiving/receivePriceJumpAlert';
import { getPriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';

export type InvoicePriceJumpRow = {
  lineIndex: number;
  productId: string;
  productName: string;
  priorReceiveCaseCost: number;
  invoiceCost: number;
  changePct: number;
};

type CheckInvoiceLine = {
  productId?: string;
  invoiceUnitCost: number;
  lineName?: string;
  createNew?: boolean;
};

export async function computeInvoicePriceJumps(lines: CheckInvoiceLine[]): Promise<{
  priceJumps: InvoicePriceJumpRow[];
  priceJumpThresholdPct: number;
}> {
  const threshold = await getPriceChangeThresholdPct();
  const productIds = [
    ...new Set(lines.map((line) => line.productId?.trim()).filter((id): id is string => Boolean(id))),
  ];
  const products =
    productIds.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, receiveCaseCost: true },
        });
  const byId = new Map(products.map((row) => [row.id, row]));
  const priceJumps: InvoicePriceJumpRow[] = [];

  lines.forEach((line, lineIndex) => {
    const productId = line.productId?.trim() ?? '';
    if (!productId) return;
    const product = byId.get(productId);
    if (!product) return;
    const prior = product.receiveCaseCost;
    if (
      !isReceivePriceJump({
        priorReceiveCaseCost: prior,
        invoiceCaseCost: line.invoiceUnitCost,
        thresholdPct: threshold,
        createNew: line.createNew,
      })
    ) {
      return;
    }
    const changePct = signedReceiveCaseCostChangePct(line.invoiceUnitCost, prior ?? 0);
    if (changePct === null) return;
    priceJumps.push({
      lineIndex,
      productId,
      productName: line.lineName?.trim() || product.name,
      priorReceiveCaseCost: prior ?? 0,
      invoiceCost: line.invoiceUnitCost,
      changePct,
    });
  });

  return { priceJumps, priceJumpThresholdPct: threshold };
}

type DraftLineForJump = {
  product_id?: string;
  unit_cost?: number;
  line_name?: string;
  create_new?: boolean;
};

export function countDraftPriceJumps(
  lines: DraftLineForJump[],
  receiveCosts: Map<string, number | null>,
  thresholdPct: number
): number {
  let count = 0;
  for (const line of lines) {
    const productId = line.product_id?.trim() ?? '';
    if (!productId) continue;
    if (
      isReceivePriceJump({
        priorReceiveCaseCost: receiveCosts.get(productId) ?? null,
        invoiceCaseCost: typeof line.unit_cost === 'number' ? line.unit_cost : 0,
        thresholdPct,
        createNew: line.create_new === true,
      })
    ) {
      count += 1;
    }
  }
  return count;
}

export async function loadReceiveCaseCostsForProductIds(
  productIds: string[]
): Promise<Map<string, number | null>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, receiveCaseCost: true },
  });
  return new Map(rows.map((row) => [row.id, row.receiveCaseCost]));
}