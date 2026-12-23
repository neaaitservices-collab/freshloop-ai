import { NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { prisma } from '@/lib/db/prisma';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const actor = await requireAdminStaff();
    const storeId = await posStoreIdForAdminRequest();
    const result = await syncSquareConnectionForStore({ storeId, staffId: actor.id });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return handleApiRouteError('POST /api/admin/pos/sync', error, 'POS sync failed.');
  }
}