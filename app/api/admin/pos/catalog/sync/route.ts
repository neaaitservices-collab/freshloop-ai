import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { prisma } from '@/lib/db/prisma';
import { syncPosCatalogForStore } from '@/lib/domains/pos/catalogSync';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { posCatalogSyncBodySchema } from '@/lib/security/schemas/inventory';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'pos-catalog-sync', 12);
    if (limited) return limited;
    const body = await parseJsonBody(req, posCatalogSyncBodySchema);
    const storeId = await posStoreIdForAdminRequest();
    const result = await syncPosCatalogForStore({
      storeId,
      dryRun: body.dryRun === true,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'POS catalog sync failed.');
  }
}