import type { Prisma, PrismaClient } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

type MatchDb = Prisma.TransactionClient | PrismaClient;

export type PosItemMatchLink = {
  productId: string | null;
  bundleId: string | null;
};

/** Prisma P2022 means the additive bundle_id column is not migrated yet. */
export function isMissingPosItemMatchBundleColumn(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2022';
}

/**
 * Read a POS item match with bundleId. If the column is absent, retry without it
 * and treat the row as a product match so Square sync stays up before migration.
 */
export async function readPosItemMatchLink(
  db: MatchDb,
  input: { connectionId: string; externalItemId: string }
): Promise<PosItemMatchLink | null> {
  const where = {
    connectionId_externalItemId: {
      connectionId: input.connectionId,
      externalItemId: input.externalItemId,
    },
  };
  try {
    const row = await db.posItemMatch.findUnique({
      where,
      select: { productId: true, bundleId: true },
    });
    if (!row) return null;
    return { productId: row.productId, bundleId: row.bundleId };
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    const row = await db.posItemMatch.findUnique({
      where,
      select: { productId: true },
    });
    if (!row) return null;
    return { productId: row.productId, bundleId: null };
  }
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
