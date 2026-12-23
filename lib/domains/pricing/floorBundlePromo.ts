import { prisma } from '@/lib/db/prisma';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { computeBundleDealEconomics } from '@/lib/domains/pricing/bundleDealEconomics';
import type { FloorBundlePromoView } from '@/lib/domains/pricing/floorBundlePromoTypes';

export type { FloorBundlePromoView } from '@/lib/domains/pricing/floorBundlePromoTypes';

function toView(row: {
  id: string;
  productId: string;
  minUnits: number;
  bundlePrice: number;
  label: string | null;
  isActive: boolean;
  updatedAt: Date;
  product: {
    name: string;
    standardCost: number | null;
    retailPrice: number | null;
    regularRetailPrice: number | null;
  };
}): FloorBundlePromoView {
  const unitCost = row.product.standardCost ?? 0;
  const regularUnitPrice = row.product.regularRetailPrice ?? row.product.retailPrice;
  return {
    id: row.id,
    productId: row.productId,
    productName: row.product.name,
    minUnits: row.minUnits,
    bundlePrice: row.bundlePrice,
    label: row.label,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
    economics: computeBundleDealEconomics({
      minUnits: row.minUnits,
      bundlePrice: row.bundlePrice,
      unitCost,
      regularUnitPrice,
    }),
  };
}

const productSelect = {
  name: true,
  standardCost: true,
  retailPrice: true,
  regularRetailPrice: true,
} as const;

async function writeStoreDeactivateWhere(productId: string) {
  const storeCount = await prisma.store.count();
  const base = { productId, isActive: true as const };
  if (storeCount < 2) return base;
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? '';
  const writeId = (await storeIdForWrite()) ?? defaultStoreId;
  const scope: OperationalStoreScope = {
    storeId: writeId,
    defaultStoreId,
    isDefaultStore: writeId === defaultStoreId,
    multiStore: true,
  };
  const storeWhere = operationalStoreWhere(scope);
  return { ...base, ...(storeWhere ?? {}) };
}

function promoMatchesScope(
  promoStoreId: string | null,
  scope: OperationalStoreScope
): boolean {
  if (!scope.multiStore) return true;
  if (promoStoreId == null) return scope.isDefaultStore;
  return promoStoreId === scope.storeId;
}

export async function listFloorBundlePromos(
  activeOnly = true,
  scope?: OperationalStoreScope
): Promise<FloorBundlePromoView[]> {
  const storeWhere = operationalStoreWhere(scope);
  const rows = await prisma.floorBundlePromo.findMany({
    where: {
      ...(activeOnly ? { isActive: true } : {}),
      ...(storeWhere ?? {}),
    },
    include: { product: { select: productSelect } },
    orderBy: { updatedAt: 'desc' },
  });
  return rows.map(toView);
}

export async function getFloorBundlePromoForProduct(
  productId: string,
  scope?: OperationalStoreScope
): Promise<FloorBundlePromoView | null> {
  const storeWhere = operationalStoreWhere(scope);
  const row = await prisma.floorBundlePromo.findFirst({
    where: { productId, isActive: true, ...(storeWhere ?? {}) },
    orderBy: { updatedAt: 'desc' },
    include: { product: { select: productSelect } },
  });
  return row ? toView(row) : null;
}

export async function upsertFloorBundlePromo(input: {
  productId: string;
  minUnits: number;
  bundlePrice: number;
  label?: string | null;
  createdById: string;
}): Promise<FloorBundlePromoView> {
  const minUnits = Math.floor(input.minUnits);
  if (!Number.isFinite(minUnits) || minUnits < 2) {
    throw new Error('Bundle promos require at least 2 units.');
  }
  const bundlePrice = Number(input.bundlePrice);
  if (!Number.isFinite(bundlePrice) || bundlePrice <= 0) {
    throw new Error('Enter a bundle price greater than zero.');
  }

  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new Error('Item was not found.');

  const defaultLabel = `${minUnits} for $${bundlePrice.toFixed(2)}`;

  await prisma.floorBundlePromo.updateMany({
    where: await writeStoreDeactivateWhere(input.productId),
    data: { isActive: false },
  });

  const row = await prisma.floorBundlePromo.create({
    data: {
      storeId: (await storeIdForWrite()) ?? undefined,
      productId: input.productId,
      minUnits,
      bundlePrice,
      label: input.label?.trim() || defaultLabel,
      createdById: input.createdById,
      isActive: true,
    },
    include: { product: { select: productSelect } },
  });

  return toView(row);
}

export async function deactivateFloorBundlePromo(
  id: string,
  scope?: OperationalStoreScope
): Promise<void> {
  const storeCount = await prisma.store.count();
  if (storeCount >= 2 && scope?.multiStore) {
    const existing = await prisma.floorBundlePromo.findFirst({ where: { id } });
    if (!existing || !promoMatchesScope(existing.storeId, scope)) {
      return;
    }
  }
  await prisma.floorBundlePromo.updateMany({
    where: { id },
    data: { isActive: false },
  });
}
