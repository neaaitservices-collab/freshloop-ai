import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import { excludeVolumetricScrapFromStock, prisma } from '@/lib/domains/inventory/ledger';
import {
  catalogDuplicateScore,
  catalogNamePreference,
  normalizeProductNameForMatch,
} from '@/lib/domains/inventory/productMatching';
import {
  duplicatePairKey,
  loadDismissedDuplicatePairs,
} from '@/lib/domains/inventory/catalogDuplicateDismissals';
import { formatCad } from '@/lib/utils/money';

export type CatalogProductRef = {
  id: string;
  name: string;
  department: string;
  onHand?: number;
  unitCost?: number;
  catalogActive?: boolean;
};

export type DuplicateMatchReason = 'normalized_name' | 'supplier_code';

export type DuplicateCatalogMember = {
  id: string;
  name: string;
  onHand: number;
  unitCost: number;
};

export type DuplicateCatalogGroup = {
  primaryId: string;
  primaryName: string;
  members: DuplicateCatalogMember[];
  matchScore: number;
  matchReasons: DuplicateMatchReason[];
};

function pairMatchScore(a: CatalogProductRef, b: CatalogProductRef): number {
  if (canonicalDepartmentCode(a.department) !== canonicalDepartmentCode(b.department)) return 0;
  return Math.max(catalogDuplicateScore(a.name, b.name), catalogDuplicateScore(b.name, a.name));
}

export { catalogMergeReferenceId, mergeCatalogSkusWithLedger } from '@/lib/domains/catalog/mergeProducts';

export function pickPrimaryProduct(members: CatalogProductRef[]): CatalogProductRef {
  return [...members].sort((a, b) => {
    const pref = catalogNamePreference(b.name) - catalogNamePreference(a.name);
    if (pref !== 0) return pref;
    const stock = (b.onHand ?? 0) - (a.onHand ?? 0);
    if (stock !== 0) return stock;
    if (Boolean(b.catalogActive) !== Boolean(a.catalogActive)) {
      return Number(Boolean(b.catalogActive)) - Number(Boolean(a.catalogActive));
    }
    return a.name.localeCompare(b.name);
  })[0];
}

function unionPairsFromSupplierCodes(
  productIds: Set<string>,
  links: ReadonlyArray<{ supplierId: string; matchKey: string; productId: string }>
): Array<[string, string]> {
  const buckets = new Map<string, string[]>();
  for (const link of links) {
    if (!productIds.has(link.productId)) continue;
    const key = `${link.supplierId}:${link.matchKey}`;
    const list = buckets.get(key) ?? [];
    list.push(link.productId);
    buckets.set(key, list);
  }
  const pairs: Array<[string, string]> = [];
  for (const ids of buckets.values()) {
    const unique = [...new Set(ids)];
    if (unique.length < 2) continue;
    const head = unique[0]!;
    for (let i = 1; i < unique.length; i++) {
      pairs.push([head, unique[i]!]);
    }
  }
  return pairs;
}

function reasonsForGroup(
  members: CatalogProductRef[],
  supplierPairs: Array<[string, string]>,
  minScore: number
): DuplicateMatchReason[] {
  const reasons = new Set<DuplicateMatchReason>();
  const ids = new Set(members.map((m) => m.id));
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      if (pairMatchScore(members[i]!, members[j]!) >= minScore) {
        reasons.add('normalized_name');
      }
      const a = normalizeProductNameForMatch(members[i]!.name);
      const b = normalizeProductNameForMatch(members[j]!.name);
      if (a && a === b) reasons.add('normalized_name');
    }
  }
  for (const [left, right] of supplierPairs) {
    if (ids.has(left) && ids.has(right)) reasons.add('supplier_code');
  }
  return reasons.size > 0 ? [...reasons] : ['normalized_name'];
}

/** Cluster purchasable SKUs that describe the same item (normalized name and/or supplier code). */
export function findDuplicateCatalogGroups(
  products: CatalogProductRef[],
  minScore = 85,
  extraPairs: Array<[string, string]> = [],
  dismissedPairs: ReadonlyArray<readonly [string, string]> = []
): DuplicateCatalogGroup[] {
  const purchasable = products.filter((p) => p.id && p.name.trim());
  const parent = new Map<string, string>();
  const idSet = new Set(purchasable.map((p) => p.id));
  const dismissedKeys = new Set<string>();
  for (const [a, b] of dismissedPairs) {
    const key = duplicatePairKey(a, b);
    if (key) dismissedKeys.add(key);
  }
  const membersByRoot = new Map<string, string[]>();

  function pairIsDismissed(a: string, b: string): boolean {
    const key = duplicatePairKey(a, b);
    return Boolean(key && dismissedKeys.has(key));
  }

  function clusterMembers(root: string): string[] {
    return membersByRoot.get(root) ?? [root];
  }

  function find(id: string): string {
    const parentId = parent.get(id);
    if (!parentId || parentId === id) return id;
    const root = find(parentId);
    parent.set(id, root);
    return root;
  }

  function union(a: string, b: string) {
    if (!idSet.has(a) || !idSet.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    const listA = clusterMembers(ra);
    const listB = clusterMembers(rb);
    for (const x of listA) {
      for (const y of listB) {
        const key = duplicatePairKey(x, y);
        if (key && dismissedKeys.has(key)) return;
      }
    }
    parent.set(rb, ra);
    membersByRoot.set(ra, [...new Set([...listA, ...listB])]);
    membersByRoot.delete(rb);
  }

  for (let i = 0; i < purchasable.length; i++) {
    for (let j = i + 1; j < purchasable.length; j++) {
      const idA = purchasable[i].id;
      const idB = purchasable[j].id;
      if (pairIsDismissed(idA, idB)) continue;
      const score = pairMatchScore(purchasable[i], purchasable[j]);
      if (score >= minScore) union(idA, idB);
      const a = normalizeProductNameForMatch(purchasable[i].name);
      const b = normalizeProductNameForMatch(purchasable[j].name);
      if (a && a === b) union(idA, idB);
    }
  }

  for (const [a, b] of extraPairs) {
    if (!pairIsDismissed(a, b)) union(a, b);
  }

  const buckets = new Map<string, CatalogProductRef[]>();
  for (const product of purchasable) {
    const root = find(product.id);
    const list = buckets.get(root) ?? [];
    list.push(product);
    buckets.set(root, list);
  }

  const groups: DuplicateCatalogGroup[] = [];
  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    const primary = pickPrimaryProduct(members);
    const duplicates = members.filter((m) => m.id !== primary.id);
    let bestPair = minScore;
    for (const dup of duplicates) {
      bestPair = Math.max(bestPair, pairMatchScore(primary, dup));
    }
    groups.push({
      primaryId: primary.id,
      primaryName: primary.name,
      matchScore: Number(bestPair.toFixed(1)),
      matchReasons: reasonsForGroup(members, extraPairs, minScore),
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        onHand: Number(m.onHand ?? 0),
        unitCost: Number((m.unitCost ?? 0).toFixed(4)),
      })),
    });
  }

  return groups.sort((a, b) => b.members.length - a.members.length || a.primaryName.localeCompare(b.primaryName));
}

const DUPLICATE_CATALOG_CACHE_MS = 60_000;
let duplicateCatalogCache: { at: number; value: Promise<DuplicateCatalogGroup[]> } | null = null;

export function invalidateDuplicateCatalogCache(): void {
  duplicateCatalogCache = null;
}

async function loadDuplicateCatalogGroups(): Promise<DuplicateCatalogGroup[]> {
  const rows = await prisma.product.findMany({
    where: { isManufactured: false, catalogActive: true },
    select: {
      id: true,
      name: true,
      department: true,
      catalogActive: true,
      standardCost: true,
    },
    orderBy: { name: 'asc' },
  });

  const productIds = rows.map((row) => row.id);
  const stockRows =
    productIds.length === 0
      ? []
      : await prisma.inventoryTransaction.groupBy({
          by: ['productId'],
          where: {
            AND: [{ productId: { in: productIds } }, excludeVolumetricScrapFromStock()],
          },
          _sum: { qtyChange: true },
        });
  const onHandByProduct = new Map(
    stockRows.map((row) => [row.productId, Number((row._sum.qtyChange ?? 0).toFixed(2))])
  );

  const codeLinks =
    productIds.length === 0
      ? []
      : await prisma.supplierProductMatch.findMany({
          where: { matchType: 'code', productId: { in: productIds } },
          select: { supplierId: true, matchKey: true, productId: true },
        });

  const idSet = new Set(productIds);
  const extraPairs = unionPairsFromSupplierCodes(idSet, codeLinks);

  const refs: CatalogProductRef[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    department: row.department,
    catalogActive: row.catalogActive,
    onHand: onHandByProduct.get(row.id) ?? 0,
    unitCost: row.standardCost ?? 0,
  }));

  const dismissedPairs = await loadDismissedDuplicatePairs();
  return findDuplicateCatalogGroups(refs, 85, extraPairs, dismissedPairs);
}

export function listDuplicateCatalogGroups(): Promise<DuplicateCatalogGroup[]> {
  const now = Date.now();
  if (duplicateCatalogCache && now - duplicateCatalogCache.at < DUPLICATE_CATALOG_CACHE_MS) {
    return duplicateCatalogCache.value;
  }
  const value = loadDuplicateCatalogGroups().catch((error: unknown) => {
    duplicateCatalogCache = null;
    throw error;
  });
  duplicateCatalogCache = { at: now, value };
  return value;
}

export function mergeConfirmSummary(input: {
  primary: DuplicateCatalogMember;
  losers: DuplicateCatalogMember[];
}): string {
  const lines = [
    `Keep: ${input.primary.name} (${input.primary.onHand} on hand @ ${formatCad(input.primary.unitCost)})`,
    ...input.losers.map(
      (row) => `Merge: ${row.name} (${row.onHand} on hand @ ${formatCad(row.unitCost)})`
    ),
    '',
    'On-hand stock transfers through the inventory ledger. Supplier codes and barcodes move to the surviving SKU. Duplicate rows are archived.',
  ];
  return lines.join('\n');
}