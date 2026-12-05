import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';

let markdownColumnReady: Promise<void> | null = null;

const MARKDOWN_COLUMN = 'regularRetailPrice';

/**
 * True when products.regularRetailPrice is already in the catalog.
 * A plain read, not ALTER TABLE: ADD COLUMN IF NOT EXISTS still takes
 * AccessExclusiveLock, and a waiter for that lock blocks every later
 * products read and insert until the lock holder commits.
 */
async function markdownColumnPresent(): Promise<boolean> {
  const found = await prisma.$queryRaw<Array<{ column_name: string }>>`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'products'
      AND column_name = ${MARKDOWN_COLUMN}
    LIMIT 1
  `;
  return found.length > 0;
}

/** Idempotent: adds products.regularRetailPrice when migration was not applied yet. */
export function ensureProductMarkdownColumn(): Promise<void> {
  if (!markdownColumnReady) {
    markdownColumnReady = markdownColumnPresent()
      .then(async (present) => {
        if (present) return;
        await prisma.$executeRawUnsafe(
          'ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "regularRetailPrice" DOUBLE PRECISION;'
        );
      })
      .catch((error: unknown) => {
        markdownColumnReady = null;
        throw error;
      });
  }
  return markdownColumnReady;
}

export async function readProductRetailPrices(
  productId: string
): Promise<{ retailPrice: number | null; regularRetailPrice: number | null }> {
  await ensureProductMarkdownColumn();
  const rows = await prisma.$queryRaw<
    Array<{ retailPrice: number | null; regularRetailPrice: number | null }>
  >`
    SELECT "retailPrice", "regularRetailPrice"
    FROM products
    WHERE id = ${productId}
    LIMIT 1
  `;
  const row = rows[0];
  return {
    retailPrice: row?.retailPrice ?? null,
    regularRetailPrice: row?.regularRetailPrice ?? null,
  };
}

export async function writeProductMarkdownPrices(
  productId: string,
  regularRetailPrice: number,
  retailPrice: number,
  db?: Prisma.TransactionClient
): Promise<void> {
  await ensureProductMarkdownColumn();
  const client = db ?? prisma;
  await client.$executeRaw`
    UPDATE products
    SET
      "regularRetailPrice" = ${regularRetailPrice},
      "retailPrice" = ${retailPrice},
      "updatedAt" = NOW()
    WHERE id = ${productId}
  `;
}
