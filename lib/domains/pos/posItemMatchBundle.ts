import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

type MatchDb = Prisma.TransactionClient | PrismaClient;

export type PosItemMatchLink = {
  productId: string | null;
  bundleId: string | null;
};

export type BundleColumnRun = {
  bundleColumnAvailable: boolean;
};

/** Prisma P2022 means the additive bundle_id column is not migrated yet. */
export function isMissingPosItemMatchBundleColumn(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2022';
}

/**
 * Probe on the global client, outside any caller transaction.
 * A P2022 inside Postgres aborts the transaction, so in-transaction reads
 * must use this result and never select bundle_id when it is absent.
 */
export async function probePosItemMatchBundleColumn(
  db: PrismaClient = prisma
): Promise<boolean> {
  const rows = await db.$queryRaw<Array<{ present: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'pos_item_matches'
        AND column_name = 'bundle_id'
    ) AS present
  `;
  return rows[0]?.present === true;
}

export async function bundleColumnRun(
  explicit?: boolean
): Promise<BundleColumnRun> {
  if (typeof explicit === 'boolean') return { bundleColumnAvailable: explicit };
  return { bundleColumnAvailable: await probePosItemMatchBundleColumn() };
}

/**
 * Read a POS item match. When bundleColumnAvailable is false, select productId
 * only and treat the row as a product match.
 */
export async function readPosItemMatchLink(
  db: MatchDb,
  input: {
    connectionId: string;
    externalItemId: string;
    bundleColumnAvailable?: boolean;
  }
): Promise<PosItemMatchLink | null> {
  const where = {
    connectionId_externalItemId: {
      connectionId: input.connectionId,
      externalItemId: input.externalItemId,
    },
  };
  const bundleColumnAvailable =
    input.bundleColumnAvailable ?? (await probePosItemMatchBundleColumn());
  if (!bundleColumnAvailable) {
    const row = await db.posItemMatch.findUnique({
      where,
      select: { productId: true },
    });
    if (!row) return null;
    return { productId: row.productId, bundleId: null };
  }
  const row = await db.posItemMatch.findUnique({
    where,
    select: { productId: true, bundleId: true },
  });
  if (!row) return null;
  return { productId: row.productId, bundleId: row.bundleId };
}

/** Unmatched means neither a product nor a bundle is linked. */
export async function findUnmatchedPosItemMatches(
  db: MatchDb,
  connectionId: string
): Promise<
  Array<{
    id: string;
    externalItemId: string;
    externalName: string | null;
    externalSku: string | null;
  }>
> {
  const select = {
    id: true,
    externalItemId: true,
    externalName: true,
    externalSku: true,
  } as const;
  try {
    return await db.posItemMatch.findMany({
      where: { connectionId, productId: null, bundleId: null },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select,
    });
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    return db.posItemMatch.findMany({
      where: { connectionId, productId: null },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select,
    });
  }
}

export async function findMatchedPosBundleRows(
  db: MatchDb,
  connectionId: string
): Promise<
  Array<{
    id: string;
    externalItemId: string;
    externalName: string | null;
    externalSku: string | null;
    bundleId: string;
    bundleName: string;
  }>
> {
  try {
    const rows = await db.posItemMatch.findMany({
      where: { connectionId, bundleId: { not: null } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        externalItemId: true,
        externalName: true,
        externalSku: true,
        bundleId: true,
        bundle: { select: { name: true } },
      },
    });
    return rows.flatMap((row) =>
      row.bundleId && row.bundle
        ? [
            {
              id: row.id,
              externalItemId: row.externalItemId,
              externalName: row.externalName,
              externalSku: row.externalSku,
              bundleId: row.bundleId,
              bundleName: row.bundle.name,
            },
          ]
        : []
    );
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    return [];
  }
}
