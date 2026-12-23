import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { prisma } from '@/lib/db/prisma';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { getDefaultParCasesForStore } from '@/lib/domains/stores/storeSettingsForStore';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { handleApiRouteError, logServerError } from '@/lib/domains/ai/apiError';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import { POS_INITIAL_SYNC_WINDOW_MS } from '@/lib/domains/pos/syncWindow';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import {
  posCreateCatalogBodySchema,
  posItemMatchBodySchema,
} from '@/lib/security/schemas/posConnector';
import { approvePosItemMatch } from '@/lib/domains/pos/approvePosMatch';
import { createCatalogProductFromPosItem } from '@/lib/domains/pos/catalogSync';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const body = await parseJsonBody(req, posItemMatchBodySchema);
    const storeId = await posStoreIdForAdminRequest();
    const match = await prisma.posItemMatch.findFirst({
      where: { id: body.matchId, connectionId: connection.id },
    });
    if (!match) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const updated = await prisma.posItemMatch.findFirst({
      where: { id: match.id },
    });
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const approval = await approvePosItemMatch({
      matchId: match.id,
      connectionId: connection.id,
      productId: body.productId,
      posBarcode: body.posBarcode ?? match.externalSku,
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

    return NextResponse.json({
      success: true,
      match: updated,
      storeId,
      backfill,
      barcodeConflict: approval.barcodeConflict,
    });
  } catch (error) {
    return handleApiRouteError('PATCH /api/admin/pos/matches', error, 'Could not save match.');
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const body = await parseJsonBody(req, posCreateCatalogBodySchema);
    const match = await prisma.posItemMatch.findFirst({
      where: { id: body.matchId, connectionId: connection.id },
    });
    if (!match) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const storeId = await posStoreIdForAdminRequest();
    const storeDefaultPar = await getDefaultParCasesForStore(storeId);
    const productId = await createCatalogProductFromPosItem({
      connectionId: connection.id,
      externalItemId: match.externalItemId,
      storeDefaultPar,
    });
    return NextResponse.json({ success: true, productId, matchId: match.id });
  } catch (error) {
    return handleApiRouteError('PATCH /api/admin/pos/matches', error, 'Could not save match.');
  }
}