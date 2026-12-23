import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { cronAuthorized } from '@/lib/domains/pos/cronAuth';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';

export const dynamic = 'force-dynamic';

const CRON_ACTOR = 'pos-cron';

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !cronAuthorized(req.headers.get('authorization'), secret)) {
    return NextResponse.json({ success: false, error: 'Unauthorized cron.' }, { status: 401 });
  }

  const storeCount = await prisma.store.count();
  if (storeCount < 2) {
    const storeId = await callerStoreId(prisma);
    const connection = await prisma.posConnection.findUnique({
      where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
    });
    if (
      !connection ||
      connection.status !== PosConnectionStatus.CONNECTED ||
      !connection.encryptedAccessToken?.trim()
    ) {
      return NextResponse.json({ success: true, skipped: true, reason: 'square_not_connected' });
    }

    try {
      const result = await syncSquareConnectionForStore({ storeId, staffId: CRON_ACTOR });
      return NextResponse.json({ success: true, ...result });
    } catch (error) {
      if (error instanceof Error && error.message === 'Square is not connected for this store.') {
        return NextResponse.json({ success: true, skipped: true, reason: 'square_not_connected' });
      }
      throw error;
    }
  }

  const connections = await prisma.posConnection.findMany({
    where: {
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      encryptedAccessToken: { not: null },
    },
    select: { storeId: true },
  });
  const tokenized = connections.filter((row) => row.storeId);
  if (tokenized.length === 0) {
    return NextResponse.json({ success: true, skipped: true, reason: 'square_not_connected' });
  }

  const stores: Array<
    { storeId: string; skipped?: boolean; reason?: string } & Record<string, unknown>
  > = [];

  for (const connection of tokenized) {
    try {
      const result = await syncSquareConnectionForStore({
        storeId: connection.storeId,
        staffId: CRON_ACTOR,
      });
      stores.push({ storeId: connection.storeId, ...result });
    } catch (error) {
      if (error instanceof Error && error.message === 'Square is not connected for this store.') {
        stores.push({
          storeId: connection.storeId,
          skipped: true,
          reason: 'square_not_connected',
        });
        continue;
      }
      throw error;
    }
  }

  return NextResponse.json({ success: true, stores });
}