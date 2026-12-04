import { InventoryLocation, Prisma } from '@prisma/client';
import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import {
  CATALOG_MERGE_REF_PREFIX,
  excludeVolumetricScrapFromStock,
  getMovingAverageCost,
  prisma,
  relinkMergedCatalogProductMetadata,
  transferOnHandForCatalogMerge,
} from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { readLocationOnHand } from '@/lib/domains/inventory/lots';
import {
  catalogDuplicateScore,
  catalogNamePreference,
  normalizeProductNameForMatch,
} from '@/lib/domains/inventory/productMatching';
import { formatCad } from '@/lib/utils/money';

const CONSOL_TX = { maxWait: 15_000, timeout: 45_000 } as const;

const CONSOL_LOCATIONS: InventoryLocation[] = [
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
  InventoryLocation.Main_Storage,
];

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

export function catalogMergeReferenceId(
  primaryId: string,
  sourceId: string,
  location: InventoryLocation
): string {
  return `${CATALOG_MERGE_REF_PREFIX}${primaryId}:${sourceId}:${location}`;
}

async function lockMergeProducts(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return;
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Product" WHERE id IN (${Prisma.join(unique)}) FOR UPDATE`);
}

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
  extraPairs: Array<[string, string]> = []
): DuplicateCatalogGroup[] {
  const purchasable = products.filter((p) => p.id && p.name.trim());
  const parent = new Map<string, string>();
  const idSet = new Set(purchasable.map((p) => p.id));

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
    if (ra !== rb) parent.set(rb, ra);
  }

  for (let i = 0; i < purchasable.length; i++) {
    for (let j = i + 1; j < purchasable.length; j++) {
      const score = pairMatchScore(purchasable[i], purchasable[j]);
      if (score >= minScore) union(purchasable[i].id, purchasable[j].id);
      const a = normalizeProductNameForMatch(purchasable[i].name);
      const b = normalizeProductNameForMatch(purchasable[j].name);
      if (a && a === b) union(purchasable[i].id, purchasable[j].id);
    }
  }

  for (const [a, b] of extraPairs) union(a, b);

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

async function assertConsolidateAllowed(primaryId: string, sourceIds: string[]) {
  const ids = [primaryId, ...sourceIds];
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, isManufactured: true, department: true },
  });
  if (products.length !== ids.length) {
    throw new Error('One or more products were not found.');
  }
  if (products.some((p) => p.isManufactured)) {
    throw new Error('Manufactured SKUs cannot be consolidated.');
  }
  const primary = products.find((p) => p.id === primaryId);
  if (!primary) throw new Error('Primary product not found.');
  const dept = canonicalDepartmentCode(primary.department);
  if (products.some((p) => canonicalDepartmentCode(p.department) !== dept)) {
    throw new Error('Consolidation group must share the same department.');
  }
}

async function resolveUnitCost(productId: string, fallback: number | null): Promise<number> {
  try {
    const mac = await getMovingAverageCost(productId);
    if (mac > 0) return Number(mac.toFixed(4));
  } catch {
    /* use fallback */
  }
  if (fallback && fallback > 0) return Number(fallback.toFixed(4));
  return 0;
}

/** Move on-hand qty to the primary SKU via ledger transfer rows; archive duplicates. */
export async function mergeCatalogProducts(input: {
  primaryId: string;
  mergeProductIds: string[];
  staffId: string;
}): Promise<{ primaryId: string; mergedIds: string[]; unitsMoved: number }> {
  const primaryId = input.primaryId.trim();
  const mergeProductIds = [...new Set(input.mergeProductIds.map((id) => id.trim()).filter(Boolean))].filter(
    (id) => id !== primaryId
  );
  if (mergeProductIds.length === 0) {
    throw new Error('Select at least one duplicate SKU to combine with the primary.');
  }

  await assertConsolidateAllowed(primaryId, mergeProductIds);

  const primary = await prisma.product.findUnique({
    where: { id: primaryId },
    select: { id: true, name: true, standardCost: true, shelfLifeDays: true },
  });
  if (!primary) throw new Error('Primary product not found.');

  const sources = await prisma.product.findMany({
    where: { id: { in: mergeProductIds } },
    select: { id: true, name: true, standardCost: true, shelfLifeDays: true },
  });

  const actor = input.staffId.trim() || 'staff-admin';
  let unitsMoved = 0;

  await prisma.$transaction(async (tx) => {
    await lockMergeProducts(tx, [primaryId, ...mergeProductIds]);

    for (const source of sources) {
      const unitCost = await resolveUnitCost(source.id, source.standardCost);

      for (const location of CONSOL_LOCATIONS) {
        const referenceId = catalogMergeReferenceId(primaryId, source.id, location);
        const alreadyMoved = await tx.inventoryTransaction.findFirst({
          where: { referenceId },
          select: { id: true },
        });
        if (alreadyMoved) continue;

        const qty = await readLocationOnHand(tx, source.id, location);
        if (!(qty > 0.0001)) continue;

        await transferOnHandForCatalogMerge(tx, {
          staffId: actor,
          sourceProductId: source.id,
          primaryProductId: primaryId,
          sourceName: source.name,
          primaryName: primary.name,
          location,
          qty,
          unitCost,
          referenceId,
        });

        unitsMoved = Number((unitsMoved + qty).toFixed(4));
      }

      await relinkMergedCatalogProductMetadata(tx, primaryId, source.id);

      await tx.product.update({
        where: { id: source.id },
        data: { catalogActive: false },
      });
    }

    await tx.product.update({
      where: { id: primaryId },
      data: { catalogActive: true },
    });
  }, CONSOL_TX);

  invalidateInventoryCaches();
  return { primaryId, mergedIds: mergeProductIds, unitsMoved };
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

  return findDuplicateCatalogGroups(refs, 85, extraPairs);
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