import { prisma } from '@/lib/domains/inventory/ledger';

export function canonicalDuplicatePair(a: string, b: string): [string, string] | null {
  const left = a.trim();
  const right = b.trim();
  if (!left || !right || left === right) return null;
  return left < right ? [left, right] : [right, left];
}

export function duplicatePairKey(a: string, b: string): string | null {
  const pair = canonicalDuplicatePair(a, b);
  if (!pair) return null;
  return `${pair[0]}\u0000${pair[1]}`;
}

export function allDuplicatePairs(productIds: readonly string[]): Array<[string, string]> {
  const unique = [...new Set(productIds.map((id) => id.trim()).filter(Boolean))];
  const pairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const pair = canonicalDuplicatePair(unique[i]!, unique[j]!);
      if (!pair) continue;
      const key = `${pair[0]}\u0000${pair[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push(pair);
    }
  }
  return pairs;
}

export function dismissedPairKeySet(
  rows: ReadonlyArray<{ productAId: string; productBId: string }>
): Set<string> {
  const set = new Set<string>();
  for (const row of rows) {
    const key = duplicatePairKey(row.productAId, row.productBId);
    if (key) set.add(key);
  }
  return set;
}

export async function loadDismissedDuplicatePairs(): Promise<Array<[string, string]>> {
  const rows = await prisma.catalogDuplicateDismissal.findMany({
    select: { productAId: true, productBId: true },
  });
  return rows.map((row) => [row.productAId, row.productBId] as [string, string]);
}

export async function dismissDuplicateGroup(
  productIds: readonly string[],
  dismissedById: string | null
): Promise<{ dismissedPairs: number }> {
  const pairs = allDuplicatePairs(productIds);
  if (pairs.length === 0) {
    return { dismissedPairs: 0 };
  }
  await prisma.catalogDuplicateDismissal.createMany({
    data: pairs.map(([productAId, productBId]) => ({
      productAId,
      productBId,
      dismissedById,
    })),
    skipDuplicates: true,
  });
  return { dismissedPairs: pairs.length };
}