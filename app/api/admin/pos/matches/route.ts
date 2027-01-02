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
import {
  findMatchedPosBundleRows,
  isMissingPosItemMatchBundleColumn,
} from '@/lib/domains/pos/posItemMatchBundle';

export const dynamic = 'force-dynamic';

async function readMatchForConnection(matchId: string, connectionId: string) {
  try {
    return await prisma.posItemMatch.findFirst({
      where: { id: matchId, connectionId },
      select: {
        id: true,
        connectionId: true,
        externalItemId: true,
        productId: true,
        bundleId: true,
        externalName: true,
        externalSku: true,
      },
    });
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    return prisma.posItemMatch.findFirst({
      where: { id: matchId, connectionId },
      select: {
        id: true,
        connectionId: true,
        externalItemId: true,
        productId: true,
        externalName: true,
        externalSku: true,
      },
    });
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const bundlesOnly = req.nextUrl.searchParams.get('bundles') === '1';
    if (!bundlesOnly) {
      return NextResponse.json({ success: false, error: 'Unsupported match query.' }, { status: 400 });
    }
    const bundles = await prisma.bundle.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        bundleSku: true,
        _count: { select: { items: true } },
      },
    });
    const matchedBundles = await findMatchedPosBundleRows(prisma, connection.id);
    return NextResponse.json({
      success: true,
      bundles: bundles.map((bundle) => ({
        id: bundle.id,
        name: bundle.name,
        bundleSku: bundle.bundleSku,
        componentCount: bundle._count.items,
      })),
      matchedBundles,
    });
  } catch (error) {
    return handleApiRouteError('GET /api/admin/pos/matches', error, 'Could not load bundles.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const body = await parseJsonBody(req, posItemMatchBodySchema);
    const storeId = await posStoreIdForAdminRequest();
    const match = await readMatchForConnection(body.matchId, connection.id);
    if (!match) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const updated = await readMatchForConnection(match.id, connection.id);
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Match not found.' }, { status: 404 });
    }
    const approval = await approvePosItemMatch({
      matchId: match.id,
      connectionId: connection.id,
      productId: body.productId,
      bundleId: body.bundleId,
      posBarcode: body.posBarcode ?? match.externalSku,
      storeId,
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

    const saved = await readMatchForConnection(match.id, connection.id);

    return NextResponse.json({
      success: true,
      match: saved ?? updated,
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
    const match = await readMatchForConnection(body.matchId, connection.id);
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
