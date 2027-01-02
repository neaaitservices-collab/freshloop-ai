import { NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { serializePosStatus } from '@/lib/domains/pos/statusDto';
import { prisma } from '@/lib/db/prisma';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { loadPosMatchSuggestions } from '@/lib/domains/pos/posMatchSuggestions';
import {
  findMatchedPosBundleRows,
  findUnmatchedPosItemMatches,
} from '@/lib/domains/pos/posItemMatchBundle';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    const storeId = await posStoreIdForAdminRequest();
    const activeProducts = await prisma.product.count({
      where: { catalogActive: true, mergedIntoId: null },
    });
    const [unmatched, suggestedMatches, matchedBundles] = connection
      ? await Promise.all([
          findUnmatchedPosItemMatches(prisma, connection.id),
          loadPosMatchSuggestions(connection.id),
          findMatchedPosBundleRows(prisma, connection.id),
        ])
      : [[], [], []];
    return NextResponse.json({
      success: true,
      storeId,
      activeProducts,
      ...serializePosStatus(connection),
      unmatched,
      suggestedMatches,
      matchedBundles,
    });
  } catch (error) {
    return handleApiRouteError('GET /api/admin/pos/status', error, 'Could not load POS status.');
  }
}