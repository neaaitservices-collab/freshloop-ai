import type { InventoryLocation, Prisma, PrismaClient } from '@prisma/client';
import { excludeVolumetricScrapFromStock } from '@/lib/domains/inventory/ledger';

type Db = Prisma.TransactionClient | PrismaClient;

/** Ledger on-hand for one product at a location, including movements up to `at` (inclusive). */
export async function getStockAtTimestamp(
  productId: string,
  location: InventoryLocation,
  at: Date,
  client: Db
): Promise<number> {
  const aggregation = await client.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        {
          productId: productId.trim(),
          timestamp: { lte: at },
          OR: [
            { toLocation: location, qtyChange: { gt: 0 } },
            { fromLocation: location, qtyChange: { lt: 0 } },
          ],
        },
      ],
    },
    _sum: { qtyChange: true },
  });
  return Number((aggregation._sum.qtyChange ?? 0).toFixed(4));
}