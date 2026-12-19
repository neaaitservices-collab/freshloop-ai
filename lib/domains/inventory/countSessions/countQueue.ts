import type { CountLineStaffView, CountQueueProduct } from '@/lib/domains/inventory/countSessions/countSessionTypes';

export type QueueItemStatus = 'counted' | 'skipped' | 'uncounted';

export type QueueItem = {
  product: CountQueueProduct;
  status: QueueItemStatus;
};

export type QueueCounts = {
  counted: number;
  skipped: number;
  uncounted: number;
  total: number;
};

export function sortAlpha(products: CountQueueProduct[]): CountQueueProduct[] {
  return [...products].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });
}

export function lineByProductId(
  lines: CountLineStaffView[]
): Map<string, CountLineStaffView> {
  const map = new Map<string, CountLineStaffView>();
  for (const line of lines) {
    map.set(line.productId, line);
  }
  return map;
}

export function buildQueueState(
  products: CountQueueProduct[],
  lines: CountLineStaffView[],
  skippedIds: ReadonlySet<string>
): { items: QueueItem[]; counts: QueueCounts } {
  const ordered = sortAlpha(products);
  const byProduct = lineByProductId(lines);
  let counted = 0;
  let skipped = 0;
  let uncounted = 0;
  const items: QueueItem[] = ordered.map((product) => {
    if (byProduct.has(product.id)) {
      counted += 1;
      return { product, status: 'counted' as const };
    }
    if (skippedIds.has(product.id)) {
      skipped += 1;
      return { product, status: 'skipped' as const };
    }
    uncounted += 1;
    return { product, status: 'uncounted' as const };
  });
  return {
    items,
    counts: { counted, skipped, uncounted, total: ordered.length },
  };
}

function indexWithStatus(
  items: QueueItem[],
  startAfter: number,
  status: QueueItemStatus
): number | null {
  const len = items.length;
  if (len === 0) return null;
  for (let step = 1; step <= len; step += 1) {
    const index = (startAfter + step) % len;
    if (items[index]?.status === status) return index;
  }
  return null;
}

/** Next item to count: uncounted first (wrap), then skipped; null when every item is counted. */
export function nextUncountedAfter(items: QueueItem[], currentIndex: number): number | null {
  if (items.length === 0) return null;
  if (items.every((row) => row.status === 'counted')) return null;
  const uncounted = indexWithStatus(items, currentIndex, 'uncounted');
  if (uncounted != null) return uncounted;
  return indexWithStatus(items, currentIndex, 'skipped');
}

export function firstOpenQueueIndex(items: QueueItem[]): number {
  if (items.length === 0) return 0;
  const uncounted = items.findIndex((row) => row.status === 'uncounted');
  if (uncounted >= 0) return uncounted;
  const skipped = items.findIndex((row) => row.status === 'skipped');
  if (skipped >= 0) return skipped;
  return 0;
}

export function findByQuery(products: CountQueueProduct[], rawQuery: string): CountQueueProduct[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const lower = q.toLowerCase();
  return products.filter((product) => {
    if (product.name.toLowerCase().includes(lower)) return true;
    const code = product.barcode?.trim();
    if (!code) return false;
    if (code === q) return true;
    return code.toLowerCase().includes(lower);
  });
}

export function exactBarcodeMatch(
  products: CountQueueProduct[],
  rawQuery: string
): CountQueueProduct | null {
  const q = rawQuery.trim();
  if (!q) return null;
  return products.find((product) => product.barcode?.trim() === q) ?? null;
}

export function prefillFor(
  product: CountQueueProduct,
  line: CountLineStaffView | undefined
): { unit: string; quantity: string } {
  const unit = product.defaultUnit;
  if (!line || line.unit !== unit) {
    return { unit, quantity: '' };
  }
  const qty = line.countedQty;
  return { unit, quantity: Number.isFinite(qty) ? String(qty) : '' };
}

export function queueIndexForProduct(items: QueueItem[], productId: string): number {
  const index = items.findIndex((row) => row.product.id === productId);
  return index >= 0 ? index : 0;
}