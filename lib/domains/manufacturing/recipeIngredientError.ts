import { Prisma } from '@prisma/client';
import { isLivePrismaKnownRequestError } from '@/lib/db/prisma';

export const UNKNOWN_INGREDIENT_MESSAGE = 'Ingredient not found';

function metaRecord(meta: unknown): Record<string, unknown> | null {
  if (!meta || typeof meta !== 'object') return null;
  return meta as Record<string, unknown>;
}

function metaField(meta: Record<string, unknown>, key: string): string {
  const value = meta[key];
  return typeof value === 'string' ? value : '';
}

function knownRequestError(error: unknown): { code: string; meta?: unknown } | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error;
  if (isLivePrismaKnownRequestError(error)) return error;
  return null;
}

/** True when Prisma rejected a BOM write because ingredientProductId is not a product. */
export function isUnknownIngredientForeignKey(error: unknown): boolean {
  const known = knownRequestError(error);
  if (!known || known.code !== 'P2003') return false;
  const meta = metaRecord(known.meta);
  if (!meta) return false;
  return (
    metaField(meta, 'field_name').includes('ingredientProductId') ||
    metaField(meta, 'constraint').includes('ingredientProductId')
  );
}
