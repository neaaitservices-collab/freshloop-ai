import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { isAdmin } from '@/lib/utils/roles';

export class RecipeEditorCatalogError extends Error {
  readonly statusCode: 400 | 403;

  constructor(message: string, statusCode: 400 | 403) {
    super(message);
    this.name = 'RecipeEditorCatalogError';
    this.statusCode = statusCode;
  }
}

export type RecipePriceOverrideBody = {
  targetRetailPrice?: number;
  targetMarginPct?: number;
};

export type OutputCatalogSnapshot = {
  id: string;
  retailPrice: number | null;
  regularRetailPrice: number | null;
  targetMargin: number;
  standardCost: number | null;
  catalogActive: boolean;
};

const OUTPUT_CATALOG_SELECT = {
  id: true,
  retailPrice: true,
  regularRetailPrice: true,
  targetMargin: true,
  standardCost: true,
  catalogActive: true,
  isManufactured: true,
  name: true,
} as const;

function normalizeProductNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function actorMayOverrideRecipePrice(actor: AuthSessionUser): boolean {
  return isAdmin(actor.role);
}

/** Non-admin recipe editors cannot send a retail price or margin override. */
export function assertRecipePriceOverrideAllowed(
  actor: AuthSessionUser,
  body: RecipePriceOverrideBody
): void {
  if (actorMayOverrideRecipePrice(actor)) return;
  if (body.targetRetailPrice !== undefined || body.targetMarginPct !== undefined) {
    throw new RecipeEditorCatalogError(
      'Only an admin can override recipe price or margin.',
      403
    );
  }
}

/** When a non-admin names an output product, it must already be a manufactured SKU. */
export async function assertManufacturedOutputProductId(
  actor: AuthSessionUser,
  outputProductId: string | undefined
): Promise<void> {
  if (actorMayOverrideRecipePrice(actor)) return;
  const id = outputProductId?.trim();
  if (!id) return;
  const product = await prisma.product.findUnique({
    where: { id },
    select: { id: true, isManufactured: true },
  });
  if (!product || product.isManufactured !== true) {
    throw new RecipeEditorCatalogError(
      'Output product must be a manufactured catalog item.',
      400
    );
  }
}

/**
 * Snapshot catalog price fields for a non-admin save so the later restore can
 * keep retailPrice, targetMargin, standardCost, and catalogActive unchanged.
 */
export async function snapshotOutputCatalogForNonAdmin(
  actor: AuthSessionUser,
  input: { outputProductId?: string | null; name: string }
): Promise<OutputCatalogSnapshot | null> {
  if (actorMayOverrideRecipePrice(actor)) return null;

  const explicitId = input.outputProductId?.trim();
  if (explicitId) {
    const byId = await prisma.product.findUnique({
      where: { id: explicitId },
      select: OUTPUT_CATALOG_SELECT,
    });
    return byId ? toSnapshot(byId) : null;
  }

  const normalizedKey = normalizeProductNameKey(input.name);
  if (!normalizedKey) return null;
  const manufactured = await prisma.product.findMany({
    where: { isManufactured: true },
    select: OUTPUT_CATALOG_SELECT,
  });
  const matched = manufactured.find(
    (product) => normalizeProductNameKey(product.name) === normalizedKey
  );
  return matched ? toSnapshot(matched) : null;
}

export async function restoreOutputCatalogForNonAdmin(
  tx: Prisma.TransactionClient,
  snapshot: OutputCatalogSnapshot | null,
  linkedProductId: string
): Promise<void> {
  if (!snapshot || snapshot.id !== linkedProductId) return;
  await tx.product.update({
    where: { id: snapshot.id },
    data: {
      retailPrice: snapshot.retailPrice,
      regularRetailPrice: snapshot.regularRetailPrice,
      targetMargin: snapshot.targetMargin,
      standardCost: snapshot.standardCost,
      catalogActive: snapshot.catalogActive,
    },
  });
}

function toSnapshot(product: {
  id: string;
  retailPrice: number | null;
  regularRetailPrice: number | null;
  targetMargin: number;
  standardCost: number | null;
  catalogActive: boolean;
}): OutputCatalogSnapshot {
  return {
    id: product.id,
    retailPrice: product.retailPrice,
    regularRetailPrice: product.regularRetailPrice,
    targetMargin: product.targetMargin,
    standardCost: product.standardCost,
    catalogActive: product.catalogActive,
  };
}
