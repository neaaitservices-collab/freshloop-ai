import type { InventoryLocation, Prisma, PrismaClient } from '@prisma/client';
import { batchSumOnHandAllCountLocations } from '@/lib/domains/inventory/countSessions/batchStockAtTimestamp';
import { COUNT_LOCATIONS } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { getStockAtTimestamp } from '@/lib/domains/inventory/countSessions/stockAtTimestamp';
import { excludeVolumetricScrapFromStock } from '@/lib/domains/inventory/ledger';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  buildCountReviewLines,
  type CountReviewLine,
} from '@/lib/domains/inventory/countSessions/countVariance';

type Db = Prisma.TransactionClient | PrismaClient;

export async function sumOnHandAllCountLocations(
  productId: string,
  at: Date,
  client: Db,
  storeScope?: OperationalStoreScope
): Promise<number> {
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await client.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: productId.trim(),
          timestamp: { lte: at },
          OR: [
            { toLocation: { in: COUNT_LOCATIONS }, qtyChange: { gt: 0 } },
            { fromLocation: { in: COUNT_LOCATIONS }, qtyChange: { lt: 0 } },
          ],
        },
      ],
    },
    _sum: { qtyChange: true },
  });
  return Number((aggregation._sum.qtyChange ?? 0).toFixed(4));
}

export async function onHandByCountLocation(
  productId: string,
  at: Date,
  client: Db,
  storeScope?: OperationalStoreScope
): Promise<Map<InventoryLocation, number>> {
  const map = new Map<InventoryLocation, number>();
  for (const location of COUNT_LOCATIONS) {
    map.set(location, await getStockAtTimestamp(productId, location, at, client, storeScope));
  }
  return map;
}

export type GroupedCountProductLines = {
  productId: string;
  lines: CountLineView[];
  countedTotal: number;
  countedAt: Date;
  primaryLine: CountLineView;
  anyPendingVendorCredit: boolean;
};

export function groupCountLinesByProduct(lines: CountLineView[]): GroupedCountProductLines[] {
  const byProduct = new Map<string, CountLineView[]>();
  for (const line of lines) {
    const list = byProduct.get(line.productId) ?? [];
    list.push(line);
    byProduct.set(line.productId, list);
  }
  const groups: GroupedCountProductLines[] = [];
  for (const [productId, productLines] of byProduct) {
    const sorted = [...productLines].sort(
      (a, b) => new Date(b.countedAt).getTime() - new Date(a.countedAt).getTime()
    );
    const primaryLine = sorted[0]!;
    const countedAt = new Date(
      Math.max(...productLines.map((row) => new Date(row.countedAt).getTime()))
    );
    const countedTotal = Number(
      productLines.reduce((sum, row) => sum + row.countedQty, 0).toFixed(4)
    );
    groups.push({
      productId,
      lines: productLines,
      countedTotal,
      countedAt,
      primaryLine,
      anyPendingVendorCredit: productLines.some((row) => row.pendingVendorCredit),
    });
  }
  return groups;
}

export function splitLossQtyAcrossLocations(input: {
  lossQty: number;
  stockByLocation: Map<InventoryLocation, number>;
  preferredLocation: InventoryLocation;
}): Array<{ location: InventoryLocation; qty: number }> {
  const lossQty = Number(input.lossQty.toFixed(4));
  if (lossQty <= 0) return [];

  const order: InventoryLocation[] = [];
  const preferredStock = input.stockByLocation.get(input.preferredLocation) ?? 0;
  if (preferredStock > 0) {
    order.push(input.preferredLocation);
  }
  const rest = [...COUNT_LOCATIONS]
    .filter((loc) => loc !== input.preferredLocation)
  .filter((loc) => (input.stockByLocation.get(loc) ?? 0) > 0)
    .sort(
      (a, b) =>
        (input.stockByLocation.get(b) ?? 0) - (input.stockByLocation.get(a) ?? 0)
    );
  order.push(...rest);

  let remaining = lossQty;
  const allocations: Array<{ location: InventoryLocation; qty: number }> = [];
  for (const location of order) {
    if (remaining <= 0) break;
    const available = Math.max(0, input.stockByLocation.get(location) ?? 0);
    if (available <= 0) continue;
    const take = Number(Math.min(remaining, available).toFixed(4));
    if (take > 0) {
      allocations.push({ location, qty: take });
      remaining = Number((remaining - take).toFixed(4));
    }
  }
  if (remaining > 0.0001 && order.length > 0) {
    const last = allocations[allocations.length - 1];
    if (last) {
      last.qty = Number((last.qty + remaining).toFixed(4));
    } else {
      allocations.push({ location: order[0]!, qty: remaining });
    }
  }
  return allocations;
}

export function pickCountGainLocation(stockByLocation: Map<InventoryLocation, number>): InventoryLocation {
  let best: InventoryLocation = 'Retail_Floor';
  let bestQty = -1;
  for (const location of COUNT_LOCATIONS) {
    const qty = stockByLocation.get(location) ?? 0;
    if (qty > bestQty) {
      bestQty = qty;
      best = location;
    }
  }
  if (bestQty <= 0) return 'Retail_Floor';
  return best;
}

export async function buildAllLocationsCountReviewLines(
  lines: CountLineView[],
  thresholds: { thresholdPct: number; thresholdCad: number },
  client: Db,
  storeScope?: OperationalStoreScope
): Promise<CountReviewLine[]> {
  const groups = groupCountLinesByProduct(lines);
  const requests = groups
    .filter((group) => !group.anyPendingVendorCredit)
    .map((group) => ({ productId: group.productId, at: group.countedAt }));
  const expectedByProduct = await batchSumOnHandAllCountLocations(requests, client, storeScope);
  const merged: CountLineView[] = [];
  for (const group of groups) {
    const expectedQtyAtCount = group.anyPendingVendorCredit
      ? null
      : (expectedByProduct.get(group.productId.trim()) ?? 0);
    merged.push({
      ...group.primaryLine,
      countedQty: group.countedTotal,
      expectedQtyAtCount,
    });
  }
  return buildCountReviewLines(merged, thresholds);
}
