import { prisma } from '@/lib/db/prisma';
import { rankCatalogNameSuggestions } from '@/lib/domains/pos/nameSuggest';
import { suggestBundleForExternalSku } from '@/lib/domains/pos/autoMatch';
import { findUnmatchedPosItemMatches } from '@/lib/domains/pos/posItemMatchBundle';

export type PosMatchSuggestionRow = {
  matchId: string;
  externalItemId: string;
  externalName: string | null;
  externalSku: string | null;
  barcode: string | null;
  suggestions: { productId: string; name: string; score: number }[];
  bundleSuggestion?: { bundleId: string; name: string; componentCount: number } | null;
};

export async function loadPosMatchSuggestions(connectionId: string): Promise<PosMatchSuggestionRow[]> {
  const [unmatched, catalog] = await Promise.all([
    findUnmatchedPosItemMatches(prisma, connectionId),
    prisma.product.findMany({
      where: { catalogActive: true, mergedIntoId: null },
      select: { id: true, name: true },
    }),
  ]);

  const rows: PosMatchSuggestionRow[] = [];
  for (const row of unmatched) {
    const label = row.externalName ?? row.externalItemId;
    const suggestions = rankCatalogNameSuggestions({ posName: label, catalog });
    const bundleSuggestion = await suggestBundleForExternalSku(prisma, row.externalSku);
    rows.push({
      matchId: row.id,
      externalItemId: row.externalItemId,
      externalName: row.externalName,
      externalSku: row.externalSku,
      barcode: row.externalSku?.trim() || null,
      suggestions,
      bundleSuggestion,
    });
  }
  return rows;
}
