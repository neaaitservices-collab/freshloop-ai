import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import {
  ABOVE_PRICE_LIST_NOTE,
  computeAbovePriceListAlerts,
  loadActivePriceListLines,
} from '@/lib/domains/suppliers/abovePriceList';
import type { LotTx } from '@/lib/domains/inventory/lots';

type ReceiptPost = ReceivingLogPostInput & { productId?: string };

export async function recordAbovePriceListActivities(input: {
  tx: LotTx;
  supplierId: string;
  vendorInvoiceId: string | null;
  invoiceRef: string | null;
  actorId: string;
  posts: ReceiptPost[];
  packUnitCost: (post: ReceiptPost) => number;
  lineQty: (post: ReceiptPost) => number;
  storeId?: string | null;
}): Promise<void> {
  const listLines = await loadActivePriceListLines(input.tx, input.supplierId);
  if (listLines.length === 0) return;

  const productIds = [
    ...new Set(
      input.posts.map((post) => post.productId?.trim()).filter((id): id is string => Boolean(id))
    ),
  ];
  const products =
    productIds.length === 0
      ? []
      : await input.tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true },
        });
  const productNames = new Map(products.map((row) => [row.id, row.name]));

  const alerts = computeAbovePriceListAlerts({
    listLines,
    productNames,
    lines: input.posts
      .filter((post) => post.productId?.trim())
      .map((post) => ({
        productId: post.productId,
        supplierCode: post.supplierCode ?? null,
        lineName: post.itemName ?? null,
        quantity: input.lineQty(post),
        invoiceUnitCost: input.packUnitCost(post),
        invoiceUnit:
          post.yieldUnitAbbrev?.trim() ||
          post.packUnitAbbrev?.trim() ||
          post.originalUnitAbbrev?.trim() ||
          'units',
      })),
  });

  for (const alert of alerts) {
    const existing = await input.tx.supplierActivity.findFirst({
      where: {
        supplierId: input.supplierId,
        productId: alert.productId,
        type: 'PRICE_CHANGE',
        source: 'AUTO',
        vendorInvoiceId: input.vendorInvoiceId,
        note: ABOVE_PRICE_LIST_NOTE,
      },
    });
    if (existing) continue;
    await input.tx.supplierActivity.create({
      data: {
        supplierId: input.supplierId,
        type: 'PRICE_CHANGE',
        source: 'AUTO',
        productId: alert.productId,
        vendorInvoiceId: input.vendorInvoiceId,
        invoiceRef: input.invoiceRef,
        oldCost: alert.listUnitCost,
        newCost: alert.invoiceUnitCost,
        qty: alert.quantity,
        amount: alert.overcharge,
        note: ABOVE_PRICE_LIST_NOTE,
        actorId: input.actorId,
        ...(input.storeId?.trim() ? { storeId: input.storeId.trim() } : {}),
      },
    });
  }
}