import { prisma } from '@/lib/db/prisma';
import { rankCatalogNameSuggestions } from '@/lib/domains/pos/nameSuggest';

export type PosMatchSuggestionRow = {
  matchId: string;
  externalItemId: string;
  externalName: string | null;
  externalSku: string | null;
  barcode: string | null;
  suggestions: { productId: string; name: string; score: number }[];
};

export async function loadPosMatchSuggestions(connectionId: string): Promise<PosMatchSuggestionRow[]> {
  const [unmatched, catalog] = await Promise.all([
    prisma.posItemMatch.findMany({
      where: { connectionId, productId: null },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        externalItemId: true,
        externalName: true,
        externalSku: true,
      },
    }),
    prisma.product.findMany({
      where: { catalogActive: true, mergedIntoId: null },
      select: { id: true, name: true },
    }),
  ]);

  return unmatched.map((row) => {
    const label = row.externalName ?? row.externalItemId;
    const suggestions = rankCatalogNameSuggestions({ posName: label, catalog });
    return {
      matchId: row.id,
      externalItemId: row.externalItemId,
      externalName: row.externalName,
      externalSku: row.externalSku,
      barcode: row.externalSku?.trim() || null,
      suggestions,
    };
  });
}