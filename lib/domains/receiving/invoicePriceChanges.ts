import { prisma } from '@/lib/db/prisma';
import {
  isReceivePriceJump,
  signedReceiveCaseCostChangePct,
} from '@/lib/domains/receiving/receivePriceJumpAlert';
import { unitFloorPriceForMarginPreset } from '@/lib/domains/receiving/yieldPricing';
import { getPriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

export type InvoicePriceChangeRow = {
  productId: string;
  itemName: string;
  oldUnitCost: number;
  newUnitCost: number;
  changePct: number;
  currentShelfPrice: number | null;
  suggested35: number | null;
  suggested40: number | null;
};

export async function loadInvoicePriceChanges(invoiceId: string): Promise<{
  invoiceId: string;
  vendorName: string;
  invoiceNumber: string;
  thresholdPct: number;
  rows: InvoicePriceChangeRow[];
} | null> {
  const id = invoiceId.trim();
  if (!id) return null;
  const scope = await getOperationalStoreForRequest();
  const invoice = await prisma.vendorInvoice.findFirst({
    where: {
      id,
      ...(scope.storeId ? { OR: [{ storeId: scope.storeId }, { storeId: null }] } : {}),
    },
    select: {
      id: true,
      vendorName: true,
      invoiceNumber: true,
      storeId: true,
    },
  });
  if (!invoice) return null;
  if (scope.storeId && invoice.storeId && invoice.storeId !== scope.storeId) return null;

  const threshold = await getPriceChangeThresholdPct();
  const activities = await prisma.supplierActivity.findMany({
    where: {
      vendorInvoiceId: id,
      type: 'PRICE_CHANGE',
      productId: { not: null },
    },
    select: {
      productId: true,
      oldCost: true,
      newCost: true,
    },
  });

  const productIds = [
    ...new Set(activities.map((row) => row.productId).filter((pid): pid is string => Boolean(pid))),
  ];
  const products =
    productIds.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, retailPrice: true },
        });
  const productById = new Map(products.map((row) => [row.id, row]));

  const rows: InvoicePriceChangeRow[] = [];
  for (const activity of activities) {
    const productId = activity.productId?.trim() ?? '';
    if (!productId) continue;
    const oldUnitCost = activity.oldCost ?? 0;
    const newUnitCost = activity.newCost ?? 0;
    if (
      !isReceivePriceJump({
        priorReceiveCaseCost: oldUnitCost,
        invoiceCaseCost: newUnitCost,
        thresholdPct: threshold,
      })
    ) {
      continue;
    }
    const changePct = signedReceiveCaseCostChangePct(newUnitCost, oldUnitCost) ?? 0;
    const product = productById.get(productId);
    rows.push({
      productId,
      itemName: product?.name ?? 'Item',
      oldUnitCost,
      newUnitCost,
      changePct,
      currentShelfPrice: product?.retailPrice ?? null,
      suggested35: unitFloorPriceForMarginPreset(newUnitCost, '35'),
      suggested40: unitFloorPriceForMarginPreset(newUnitCost, '40'),
    });
  }

  return {
    invoiceId: id,
    vendorName: invoice.vendorName,
    invoiceNumber: invoice.invoiceNumber ?? '',
    thresholdPct: threshold,
    rows,
  };
}