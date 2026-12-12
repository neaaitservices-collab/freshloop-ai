import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { prisma } from '@/lib/db/prisma';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { handleApiRouteError, logServerError } from '@/lib/domains/ai/apiError';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import { POS_INITIAL_SYNC_WINDOW_MS } from '@/lib/domains/pos/syncWindow';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { posItemMatchBodySchema } from '@/lib/security/schemas/posConnector';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const body = await parseJsonBody(req, posItemMatchBodySchema);
    const storeId = await callerStoreId(prisma);
    const match = await prisma.posItemMatch.findFirst({
      where: { id: body.matchId, connectionId: connection.id },
    });
    if (!match) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const product = await prisma.product.findFirst({
      where: { id: body.productId, catalogActive: true },
      select: { id: true, name: true },
    });
    if (!product) {
      return NextResponse.json({ success: false, error: 'Product not found.' }, { status: 404 });
    }
    const updated = await prisma.posItemMatch.update({
      where: { id: match.id },
      data: { productId: product.id },
    });

    let backfill:
      | { ok: true; posted: number; alreadyPosted: number; skippedUnmatched: number; refunds: number; failed: number }
      | { ok: false; error: string };
    try {
      const syncResult = await syncSquareConnectionForStore({
        storeId,
        staffId: actor.id,
        sinceOverride: new Date(Date.now() - POS_INITIAL_SYNC_WINDOW_MS),
        advanceCursor: false,
      });
      backfill = {
        ok: true,
        posted: syncResult.posted,
        alreadyPosted: syncResult.alreadyPosted,
        skippedUnmatched: syncResult.skippedUnmatched,
        refunds: syncResult.refunds,
        failed: syncResult.failed.length,
      };
    } catch (error) {
      logServerError('PATCH /api/admin/pos/matches.backfill', error, { storeId, matchId: match.id });
      backfill = {
        ok: false,
        error: 'Backfill did not run; it will retry on the next sync.',
      };
    }

    return NextResponse.json({ success: true, match: updated, storeId, backfill });
  } catch (error) {
    return handleApiRouteError('PATCH /api/admin/pos/matches', error, 'Could not save match.');
  }
}