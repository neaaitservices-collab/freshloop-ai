import { Prisma, TransactionType } from '@prisma/client';
import { prisma, prismaErrorCode } from '@/lib/db/prisma';
import { getMovingAverageCost } from '@/lib/domains/inventory/ledger';
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
type BundleRecipeWrite = {
  name: string;
  bundleSku?: string;
  bundlePrice: number;
  isActive?: boolean;
  components: Array<{ productId: string; quantity: number }>;
};

type BundleRecipeUpdate = BundleRecipeWrite & { isActive: boolean };

const BUNDLE_SELECT = {
  id: true,
  name: true,
  bundleSku: true,
  bundlePrice: true,
  isActive: true,
  items: {
    select: {
      productId: true,
      quantity: true,
      product: {
        select: {
          id: true,
          name: true,
          unitType: true,
          catalogActive: true,
          mergedIntoId: true,
        },
      },
    },
  },
  _count: { select: { posItemMatches: true } },
} as const;

export class BundleRecipeError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'BundleRecipeError';
    this.status = status;
  }
}

export type BundleComponentCost = {
  productId: string;
  name: string;
  quantity: number;
  unitType: string;
  unitCost: number | null;
};

export type BundleRecipeRecord = {
  id: string;
  name: string;
  bundleSku: string;
  bundlePrice: number;
  isActive: boolean;
  componentCount: number;
  linkedSquareMatchCount: number;
  costTotal: number | null;
  costIncomplete: boolean;
  components: BundleComponentCost[];
};

export type BundleComponentSearchHit = {
  id: string;
  name: string;
  unitType: string;
  unitCost: number | null;
};

/**
 * FreshLoop parts-cost roll-up. Same formula as `toRecord`: a missing part cost
 * marks the total incomplete. Lives in the client-safe catalog mapper so Inventory
 * can import it without pulling Prisma.
 */
export { rollUpBundlePartsCost } from '@/lib/domains/bundles/bundleCatalogView';

type BundleRow = Prisma.BundleGetPayload<{ select: typeof BUNDLE_SELECT }>;

function slugifyBundleName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'bundle';
}

function isUniqueSkuConflict(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2002';
}

async function movingAverageOrUnknown(
  productId: string,
  storeScope: OperationalStoreScope | undefined
): Promise<number | null> {
  const mac = await getMovingAverageCost(productId, prisma, storeScope);
  if (!(mac > 0)) return null;
  return Number(mac.toFixed(4));
}

async function storeScopeForCost(): Promise<OperationalStoreScope | undefined> {
  const writeCtx = await resolveOperationalWriteStoreContext();
  return writeCtx.storeScope;
}

async function toRecord(
  row: BundleRow,
  storeScope: OperationalStoreScope | undefined
): Promise<BundleRecipeRecord> {
  const components: BundleComponentCost[] = [];
  let costTotal = 0;
  let costIncomplete = false;
  for (const item of row.items) {
    const unitCost = await movingAverageOrUnknown(item.productId, storeScope);
    if (unitCost == null) costIncomplete = true;
    else costTotal += unitCost * item.quantity;
    components.push({
      productId: item.productId,
      name: item.product.name,
      quantity: item.quantity,
      unitType: item.product.unitType,
      unitCost,
    });
  }
  return {
    id: row.id,
    name: row.name,
    bundleSku: row.bundleSku,
    bundlePrice: row.bundlePrice,
    isActive: row.isActive,
    componentCount: row.items.length,
    linkedSquareMatchCount: row._count.posItemMatches,
    costTotal: costIncomplete ? null : Number(costTotal.toFixed(4)),
    costIncomplete,
    components,
  };
}

async function assertActiveUnmergedProducts(
  tx: Prisma.TransactionClient,
  productIds: string[]
): Promise<void> {
  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, catalogActive: true, mergedIntoId: true },
  });
  const byId = new Map(products.map((product) => [product.id, product]));
  for (const productId of productIds) {
    const product = byId.get(productId);
    if (!product || !product.catalogActive || product.mergedIntoId) {
      throw new BundleRecipeError(
        'Every component must be an active, unmerged catalog product.',
        400
      );
    }
  }
}

async function allocateBundleSku(
  tx: Prisma.TransactionClient,
  name: string,
  requestedSku: string | undefined,
  excludeBundleId?: string
): Promise<string> {
  if (requestedSku) {
    const existing = await tx.bundle.findFirst({
      where: {
        bundleSku: requestedSku,
        ...(excludeBundleId ? { id: { not: excludeBundleId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new BundleRecipeError(
        `A FreshLoop bundle with SKU "${requestedSku}" already exists.`,
        409
      );
    }
    return requestedSku;
  }

  const base = `BUNDLE-${slugifyBundleName(name)}`;
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const candidate = suffix === 0 ? base : `${base}-${suffix + 1}`;
    const existing = await tx.bundle.findFirst({
      where: {
        bundleSku: candidate,
        ...(excludeBundleId ? { id: { not: excludeBundleId } } : {}),
      },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  throw new BundleRecipeError('Could not generate a unique FreshLoop bundle SKU.', 409);
}

async function readBundle(
  tx: Prisma.TransactionClient | typeof prisma,
  id: string
): Promise<BundleRow> {
  const row = await tx.bundle.findFirst({
    where: { id },
    select: BUNDLE_SELECT,
  });
  if (!row) {
    throw new BundleRecipeError('Bundle not found.', 404);
  }
  return row;
}

/** All FreshLoop bundles, including inactive, active rows first. */
export async function listBundles(): Promise<BundleRecipeRecord[]> {
  const storeScope = await storeScopeForCost();
  const rows = await prisma.bundle.findMany({
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    select: BUNDLE_SELECT,
  });
  const records: BundleRecipeRecord[] = [];
  for (const row of rows) {
    records.push(await toRecord(row, storeScope));
  }
  return records;
}

export async function createBundle(input: BundleRecipeWrite): Promise<BundleRecipeRecord> {
  const productIds = input.components.map((component) => component.productId);
  try {
    const createdId = await prisma.$transaction(async (tx) => {
      await assertActiveUnmergedProducts(tx, productIds);
      const bundleSku = await allocateBundleSku(tx, input.name, input.bundleSku);
      const created = await tx.bundle.create({
        data: {
          name: input.name,
          bundleSku,
          bundlePrice: input.bundlePrice,
          isActive: input.isActive ?? true,
          items: {
            create: input.components.map((component) => ({
              productId: component.productId,
              quantity: component.quantity,
            })),
          },
        },
        select: { id: true },
      });
      return created.id;
    });
    const storeScope = await storeScopeForCost();
    return toRecord(await readBundle(prisma, createdId), storeScope);
  } catch (error) {
    if (error instanceof BundleRecipeError) throw error;
    if (isUniqueSkuConflict(error)) {
      throw new BundleRecipeError('A FreshLoop bundle with that SKU already exists.', 409);
    }
    throw error;
  }
}

export async function updateBundle(
  id: string,
  input: BundleRecipeUpdate
): Promise<BundleRecipeRecord> {
  const productIds = input.components.map((component) => component.productId);
  try {
    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; bundleSku: string }>>`
        SELECT id, "bundleSku" FROM bundles WHERE id = ${id} FOR UPDATE
      `;
      const current = locked[0];
      if (!current) {
        throw new BundleRecipeError('Bundle not found.', 404);
      }
      await assertActiveUnmergedProducts(tx, productIds);
      const requestedSku = input.bundleSku?.trim();
      const nextSku = requestedSku && requestedSku.length > 0 ? requestedSku : current.bundleSku;
      if (nextSku !== current.bundleSku) {
        const sold = await tx.inventoryTransaction.findFirst({
          where: {
            transactionType: TransactionType.POS_Sale,
            notes: { startsWith: `Virtual Kitting Explode [${current.bundleSku}]` },
          },
          select: { id: true },
        });
        if (sold) {
          throw new BundleRecipeError(
            'This FreshLoop bundle already has sales, so its Square SKU cannot change.',
            409
          );
        }
      }
      const bundleSku = await allocateBundleSku(tx, input.name, nextSku, id);
      await tx.bundleItem.deleteMany({ where: { bundleId: id } });
      await tx.bundle.update({
        where: { id },
        data: {
          name: input.name,
          bundleSku,
          bundlePrice: input.bundlePrice,
          isActive: input.isActive,
        },
        select: { id: true },
      });
      await tx.bundleItem.createMany({
        data: input.components.map((component) => ({
          bundleId: id,
          productId: component.productId,
          quantity: component.quantity,
        })),
      });
    });
    const storeScope = await storeScopeForCost();
    return toRecord(await readBundle(prisma, id), storeScope);
  } catch (error) {
    if (error instanceof BundleRecipeError) throw error;
    if (isUniqueSkuConflict(error)) {
      throw new BundleRecipeError('A FreshLoop bundle with that SKU already exists.', 409);
    }
    throw error;
  }
}

/** Active, unmerged catalog products with the same moving-average cost executeBundleSale uses. */
export async function searchBundleComponents(
  query: string
): Promise<BundleComponentSearchHit[]> {
  const q = query.trim().slice(0, 80);
  const storeScope = await storeScopeForCost();
  const products = await prisma.product.findMany({
    where: {
      catalogActive: true,
      mergedIntoId: null,
      ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
    },
    orderBy: { name: 'asc' },
    take: 20,
    select: { id: true, name: true, unitType: true },
  });
  const hits: BundleComponentSearchHit[] = [];
  for (const product of products) {
    hits.push({
      id: product.id,
      name: product.name,
      unitType: product.unitType,
      unitCost: await movingAverageOrUnknown(product.id, storeScope),
    });
  }
  return hits;
}
